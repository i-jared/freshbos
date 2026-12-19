/**
 * AccountingAgent — Stateful Cloudflare Agents SDK Durable Object (`AIChatAgent`).
 *
 * Runs locally inside Docker Miniflare (or Cloudflare Workers), persisting each user's
 * conversation history & scheduled follow-ups in Durable Object SQLite and streaming
 * multi-step tool-calling responses from Google Cloud Vertex AI:
 *   - fast tier: gemini-helium
 *   - pro tier:  gemini-4-neon
 *
 * Zero-trust RBAC: every ledger tool forwards the authenticated user's session cookie
 * to `FreshbosDatabaseDO.call(...)`, so role permissions, client scoping, lock dates,
 * and audit logging are enforced identically to the REST API and MCP server.
 */
import { AIChatAgent } from "@cloudflare/ai-chat";
import type { OnChatMessageOptions } from "@cloudflare/ai-chat";
import { callable } from "agents";
import type { Connection, ConnectionContext } from "agents";
import { convertToModelMessages, pruneMessages, stepCountIs, streamText, tool } from "ai";
import type { GenerateTextOnFinishCallback, ToolSet } from "ai";
import { z } from "zod";
import { databaseStub } from "../rpc";
import type { OpName } from "../ops";
import type { OpResult, RequestMeta } from "../ops/types";
import type { WorkerEnv } from "../runtime/env";
import {
  getVertexModel,
  getVertexModelId,
  getVertexThinkingOptions,
  isVertexConfigured,
} from "./vertex";
import type { VertexModelTier } from "./vertex";

export type AccountingAgentContext = {
  pathname?: string;
  title?: string;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
};

export type AccountingAgentState = {
  modelTier: VertexModelTier;
  lastToolUsed: string | null;
  lastActivityAt: string | null;
  activeContext: AccountingAgentContext | null;
  pendingFollowups: Array<{
    id: string;
    title: string;
    notes: string;
    firedAt: string;
  }>;
};

type ScheduledFollowupPayload = {
  title: string;
  notes: string;
  href?: string;
};

const REPORT_TYPES_HINT = [
  "profit-loss",
  "balance-sheet",
  "cash-flow",
  "tax-summary",
  "trial-balance",
  "account-balances",
  "general-ledger",
  "expense-report",
  "revenue-by-client",
  "invoice-details",
  "payments-collected",
  "accounts-aging",
  "accounts-payable-aging",
  "item-sales",
  "time-entry-details",
  "project-profitability",
  "recurring-revenue",
  "bank-reconciliation",
  "audit-log",
].join(", ");

export class AccountingAgent extends AIChatAgent<WorkerEnv, AccountingAgentState> {
  maxPersistedMessages = 160;

  initialState: AccountingAgentState = {
    modelTier: "fast",
    lastToolUsed: null,
    lastActivityAt: null,
    activeContext: null,
    pendingFollowups: [],
  };

  /** Ephemeral per-isolate session header from the authenticated connection (never persisted). */
  private sessionCookie: string | null = null;
  private requestOrigin = "http://localhost:8787";

  override async onConnect(connection: Connection, ctx: ConnectionContext): Promise<void> {
    const cookie = ctx.request.headers.get("cookie");
    if (cookie) this.sessionCookie = cookie;
    try {
      this.requestOrigin = new URL(ctx.request.url).origin;
    } catch {
      // keep default
    }
    await super.onConnect(connection, ctx);
  }

  override async onRequest(request: Request): Promise<Response> {
    const cookie = request.headers.get("cookie");
    if (cookie) this.sessionCookie = cookie;
    try {
      this.requestOrigin = new URL(request.url).origin;
    } catch {
      // keep default
    }
    return super.onRequest(request);
  }

  setModelTier(tier: VertexModelTier): AccountingAgentState {
    const next: AccountingAgentState = {
      ...(this.state ?? this.initialState),
      modelTier: tier === "pro" ? "pro" : "fast",
    };
    this.setState(next);
    return next;
  }

  setActiveContext(context: AccountingAgentContext | null): AccountingAgentState {
    const next: AccountingAgentState = {
      ...(this.state ?? this.initialState),
      activeContext: context,
    };
    this.setState(next);
    return next;
  }

  listAgentSchedules() {
    return this.getSchedules().map((s) => ({
      id: s.id,
      callback: s.callback,
      type: s.type,
      time: s.time,
      payload: s.payload,
    }));
  }

  async cancelAgentSchedule(id: string): Promise<boolean> {
    return this.cancelSchedule(id);
  }

  dismissFollowup(id: string): AccountingAgentState {
    const cur = this.state ?? this.initialState;
    const next: AccountingAgentState = {
      ...cur,
      pendingFollowups: (cur.pendingFollowups ?? []).filter((f) => f.id !== id),
    };
    this.setState(next);
    return next;
  }

  /** Durable Object alarm callback fired by Cloudflare Agents SDK scheduling. */
  async runScheduledFollowup(payload: ScheduledFollowupPayload): Promise<void> {
    const cur = this.state ?? this.initialState;
    const firedAt = new Date().toISOString();
    const item = {
      id: `fup_${Date.now()}`,
      title: payload.title || "Accounting follow-up",
      notes: payload.notes || "",
      firedAt,
    };
    this.setState({
      ...cur,
      lastToolUsed: "scheduled_followup_fired",
      lastActivityAt: firedAt,
      pendingFollowups: [item, ...(cur.pendingFollowups ?? [])].slice(0, 20),
    });
  }

  private envVars(): Record<string, unknown> {
    return this.env as unknown as Record<string, unknown>;
  }

  private async callLedger(
    op: OpName,
    pathname: string,
    method: "GET" | "POST" | "PUT" | "DELETE",
    input?: unknown,
  ): Promise<unknown> {
    if (!this.sessionCookie) {
      return { ok: false, error: "Session unavailable. Refresh the page to reconnect." };
    }
    const meta: RequestMeta = {
      method,
      url: `${this.requestOrigin}${pathname}`,
      cookie: this.sessionCookie,
      authorization: null,
      userAgent: "AccountingAgent/1.0",
      forwardedProto: this.requestOrigin.startsWith("https:") ? "https" : "http",
      clientIp: "127.0.0.1",
    };
    const res = (await databaseStub().call(op, input, meta)) as OpResult;
    if (!res.ok) {
      return { ok: false, status: res.status, error: res.error };
    }
    return res.data;
  }

  override async onChatMessage(
    onFinish: GenerateTextOnFinishCallback<ToolSet>,
    options?: OnChatMessageOptions,
  ): Promise<Response | undefined> {
    const vars = this.envVars();
    if (!isVertexConfigured(vars)) {
      return new Response(
        "Google Cloud Vertex AI credentials are not configured on this instance. Mount /secrets/gcp-sa.json or set GOOGLE_VERTEX_PROJECT, GOOGLE_CLIENT_EMAIL, and GOOGLE_PRIVATE_KEY.",
        { status: 503 },
      );
    }

    const body = (options?.body ?? {}) as Record<string, unknown>;
    const bodyTier = body.modelTier === "pro" ? "pro" : body.modelTier === "fast" ? "fast" : null;
    const tier: VertexModelTier = bodyTier ?? this.state?.modelTier ?? "fast";
    const activeContext =
      (body.context as AccountingAgentContext | undefined) ?? this.state?.activeContext ?? null;
    const userName =
      typeof body.userName === "string" && body.userName.trim()
        ? body.userName.trim().slice(0, 120)
        : "Owner";

    const markTool = (name: string) => {
      const cur = this.state ?? this.initialState;
      this.setState({
        ...cur,
        modelTier: tier,
        lastToolUsed: name,
        lastActivityAt: new Date().toISOString(),
        activeContext,
      });
    };

    const tools = {
      get_business_profile: tool({
        description:
          "Get the business profile (company name, base currency, tax setup, fiscal year, timezone).",
        inputSchema: z.object({}),
        execute: async () => {
          markTool("get_business_profile");
          return this.callLedger("business.getProfile", "/api/business-profile", "GET");
        },
      }),

      get_dashboard_summary: tool({
        description:
          "Get live dashboard totals: outstanding/overdue invoices, monthly P&L, category spend, and unbilled time.",
        inputSchema: z.object({
          year: z.number().int().min(2000).max(2100).optional(),
          currency: z.string().max(10).optional(),
        }),
        execute: async (input) => {
          markTool("get_dashboard_summary");
          return this.callLedger("dashboard.summary", "/api/dashboard", "GET", input);
        },
      }),

      get_books_health: tool({
        description:
          "Run the continuous month-end close readiness & exception audit (uncategorized expenses, unmatched bank feed, duplicates, missing receipts, overdue AR/AP, trial balance check, lock date, burn rate, runway).",
        inputSchema: z.object({
          currency: z.string().max(10).optional(),
        }),
        execute: async (input) => {
          markTool("get_books_health");
          return this.callLedger("ai.closeReadiness", "/api/ai/close-readiness", "GET", input);
        },
      }),

      get_cash_forecast: tool({
        description:
          "Compute the 13-week rolling cash flow projection from cash balances, open AR/AP, recurring schedules, and operating spend.",
        inputSchema: z.object({
          weeks: z.number().int().min(4).max(26).optional(),
          currency: z.string().max(10).optional(),
        }),
        execute: async (input) => {
          markTool("get_cash_forecast");
          return this.callLedger("ai.cashForecast", "/api/ai/cash-forecast", "GET", input);
        },
      }),

      run_financial_report: tool({
        description: `Run any live financial report. Supported types: ${REPORT_TYPES_HINT}.`,
        inputSchema: z.object({
          type: z.string().min(1).max(100),
          start: z.string().optional().describe("YYYY-MM-DD"),
          end: z.string().optional().describe("YYYY-MM-DD"),
          asOf: z.string().optional().describe("YYYY-MM-DD for balance-sheet or trial-balance"),
          currency: z.string().optional(),
          method: z.enum(["accrual", "cash"]).optional(),
          compare: z.enum(["previous-period", "previous-year"]).optional(),
        }),
        execute: async (input) => {
          markTool("run_financial_report");
          return this.callLedger("reports.run", `/api/reports/${input.type}`, "GET", input);
        },
      }),

      list_records: tool({
        description:
          "Search and list accounting records: clients, invoices, estimates, expenses, expenseCategories, bills, billVendors, payments, projects, timeEntries, items, taxes, bankConnections, bankTransactions, journalEntryAccounts, manualJournalEntries, recurringProfiles.",
        inputSchema: z.object({
          resource: z.enum([
            "clients",
            "invoices",
            "estimates",
            "expenses",
            "expenseCategories",
            "bills",
            "billVendors",
            "payments",
            "projects",
            "timeEntries",
            "items",
            "taxes",
            "bankConnections",
            "bankTransactions",
            "journalEntryAccounts",
            "manualJournalEntries",
            "recurringProfiles",
          ]),
          q: z.string().optional(),
          status: z.string().optional(),
          from: z.string().optional(),
          to: z.string().optional(),
          limit: z.number().int().min(1).max(100).optional(),
        }),
        execute: async (input) => {
          markTool("list_records");
          return this.callLedger("resources.list", `/api/resources/${input.resource}`, "GET", {
            ...input,
            limit: input.limit ?? 35,
          });
        },
      }),

      get_record: tool({
        description:
          "Get full details of one invoice, estimate, client, expense, bill, or project by its sourceId.",
        inputSchema: z.object({
          resource: z.enum(["clients", "invoices", "estimates", "expenses", "bills", "projects"]),
          id: z.string().min(1),
        }),
        execute: async (input) => {
          markTool("get_record");
          return this.callLedger(
            "resources.get",
            `/api/resources/${input.resource}/${encodeURIComponent(input.id)}`,
            "GET",
            input,
          );
        },
      }),

      find_duplicate_expenses: tool({
        description: "Scan expenses for look-alike duplicate charges.",
        inputSchema: z.object({}),
        execute: async () => {
          markTool("find_duplicate_expenses");
          return this.callLedger("expenses.duplicates", "/api/expenses/duplicates", "GET", {});
        },
      }),

      create_client: tool({
        description: "Create a new client in the directory.",
        inputSchema: z.object({
          organization: z.string().min(1),
          firstName: z.string().optional(),
          lastName: z.string().optional(),
          email: z.string().email().optional(),
          phone: z.string().optional(),
          currencyCode: z.string().optional(),
          note: z.string().optional(),
        }),
        execute: async (input) => {
          markTool("create_client");
          return this.callLedger("resources.create", "/api/resources/clients", "POST", {
            resource: "clients",
            body: input,
          });
        },
      }),

      draft_invoice: tool({
        description:
          "Create a DRAFT invoice (never sends automatically). Provide clientSourceId and line items.",
        inputSchema: z.object({
          clientSourceId: z.string().min(1),
          createDate: z.string().optional().describe("YYYY-MM-DD"),
          dueDate: z.string().optional().describe("YYYY-MM-DD"),
          currencyCode: z.string().optional(),
          notes: z.string().optional(),
          terms: z.string().optional(),
          lines: z
            .array(
              z.object({
                name: z.string().min(1),
                description: z.string().optional(),
                quantity: z.number().positive(),
                unitCostAmount: z.string().min(1),
              }),
            )
            .min(1),
        }),
        execute: async (input) => {
          markTool("draft_invoice");
          return this.callLedger("resources.create", "/api/resources/invoices", "POST", {
            resource: "invoices",
            body: {
              clientSourceId: input.clientSourceId,
              createDate: input.createDate,
              dueDate: input.dueDate,
              currencyCode: input.currencyCode,
              notes: input.notes,
              terms: input.terms,
              status: "draft",
              lines: input.lines.map((l) => ({
                name: l.name,
                description: l.description ?? "",
                quantity: String(l.quantity),
                unitCostAmount: l.unitCostAmount,
              })),
            },
          });
        },
      }),

      create_expense: tool({
        description: "Log a new business expense.",
        inputSchema: z.object({
          vendor: z.string().min(1),
          amount: z.string().min(1).describe('Decimal amount e.g. "49.50"'),
          date: z.string().describe("YYYY-MM-DD"),
          currencyCode: z.string().optional(),
          categorySourceId: z.string().optional(),
          notes: z.string().optional(),
        }),
        execute: async (input) => {
          markTool("create_expense");
          return this.callLedger("expenses.create", "/api/expenses", "POST", input);
        },
      }),

      create_time_entry: tool({
        description: "Log a time entry (in hours) optionally linked to a client and project.",
        inputSchema: z.object({
          hours: z.number().positive().max(24),
          date: z.string().describe("YYYY-MM-DD"),
          clientSourceId: z.string().optional(),
          projectSourceId: z.string().optional(),
          billable: z.boolean().optional(),
          note: z.string().optional(),
        }),
        execute: async (input) => {
          markTool("create_time_entry");
          return this.callLedger("resources.create", "/api/resources/timeEntries", "POST", {
            resource: "timeEntries",
            body: {
              startedAt: `${input.date}T09:00:00Z`,
              duration: Math.round(input.hours * 3600),
              clientSourceId: input.clientSourceId,
              projectSourceId: input.projectSourceId,
              billable: input.billable ?? true,
              note: input.note ?? "",
            },
          });
        },
      }),

      draft_journal_entry: tool({
        description:
          "Post a balanced double-entry manual journal entry. Total debits MUST equal total credits. Requires explicit approval.",
        needsApproval: true,
        inputSchema: z.object({
          name: z.string().min(1),
          userEnteredDate: z.string().describe("YYYY-MM-DD"),
          description: z.string().optional(),
          currencyCode: z.string().optional(),
          lines: z
            .array(
              z.object({
                accountSourceId: z.string().min(1),
                debit: z.number().min(0),
                credit: z.number().min(0),
                description: z.string().optional(),
              }),
            )
            .min(2),
        }),
        execute: async (input) => {
          markTool("draft_journal_entry");
          const totalDebit = input.lines.reduce((s, l) => s + l.debit, 0);
          const totalCredit = input.lines.reduce((s, l) => s + l.credit, 0);
          if (Math.abs(totalDebit - totalCredit) >= 0.01) {
            return {
              ok: false,
              error: `Journal entry is not balanced: debits (${totalDebit.toFixed(2)}) != credits (${totalCredit.toFixed(2)})`,
            };
          }
          return this.callLedger(
            "resources.create",
            "/api/resources/manualJournalEntries",
            "POST",
            {
              resource: "manualJournalEntries",
              body: {
                name: input.name,
                userEnteredDate: input.userEnteredDate,
                description: input.description ?? "",
                currencyCode: input.currencyCode,
                lines: input.lines.map((l) => ({
                  accountSourceId: l.accountSourceId,
                  debit: l.debit.toFixed(2),
                  credit: l.credit.toFixed(2),
                  description: l.description ?? "",
                })),
              },
            },
          );
        },
      }),

      run_ai_categorization: tool({
        description: "Run AI categorization across uncategorized expenses right now.",
        inputSchema: z.object({
          limit: z.number().int().min(1).max(100).optional(),
        }),
        execute: async (input) => {
          markTool("run_ai_categorization");
          return this.callLedger("expenses.ai.run", "/api/expenses/ai/run", "POST", {
            limit: input.limit ?? 50,
          });
        },
      }),

      draft_collection_email: tool({
        description:
          "Draft a polite, firm, or final overdue payment reminder email for an invoice (does not send).",
        inputSchema: z.object({
          invoiceSourceId: z.string().min(1),
          tone: z.enum(["friendly", "firm", "final"]).optional(),
        }),
        execute: async (input) => {
          markTool("draft_collection_email");
          return this.callLedger("ai.collectionEmail", "/api/ai/collection-email", "POST", input);
        },
      }),

      record_invoice_payment: tool({
        description: "Record a payment received against an invoice. Requires human approval.",
        needsApproval: true,
        inputSchema: z.object({
          invoiceSourceId: z.string().min(1),
          amount: z.string().min(1),
          date: z.string().describe("YYYY-MM-DD"),
          type: z.string().optional().describe("Bank Transfer, Check, Credit Card, Cash, etc."),
          note: z.string().optional(),
        }),
        execute: async (input) => {
          markTool("record_invoice_payment");
          return this.callLedger("resources.create", "/api/resources/payments", "POST", {
            resource: "payments",
            body: {
              invoiceSourceId: input.invoiceSourceId,
              amount: input.amount,
              date: input.date,
              type: input.type ?? "Bank Transfer",
              note: input.note ?? "",
            },
          });
        },
      }),

      send_invoice_action: tool({
        description:
          "Run an invoice lifecycle action such as mark_sent or archive. Requires human approval.",
        needsApproval: true,
        inputSchema: z.object({
          invoiceSourceId: z.string().min(1),
          action: z.enum(["mark_sent", "archive", "restore"]),
        }),
        execute: async (input) => {
          markTool("send_invoice_action");
          return this.callLedger(
            "resources.action",
            `/api/resources/invoices/${encodeURIComponent(input.invoiceSourceId)}/actions/${input.action}`,
            "POST",
            { resource: "invoices", id: input.invoiceSourceId, action: input.action },
          );
        },
      }),

      schedule_accounting_followup: tool({
        description:
          "Schedule a durable accounting reminder inside Cloudflare Agents SDK (e.g., month-end close review or invoice follow-up).",
        inputSchema: z.object({
          title: z.string().min(2).max(160),
          notes: z.string().max(1000).optional(),
          delayMinutes: z
            .number()
            .int()
            .min(1)
            .max(60 * 24 * 60),
        }),
        execute: async (input) => {
          markTool("schedule_accounting_followup");
          const scheduled = await this.schedule(input.delayMinutes * 60, "runScheduledFollowup", {
            title: input.title,
            notes: input.notes ?? "",
          });
          return {
            ok: true,
            scheduleId: scheduled.id,
            firesAt: new Date(Date.now() + input.delayMinutes * 60_000).toISOString(),
          };
        },
      }),
    };

    const modelId = getVertexModelId(tier, vars);
    const contextNote = activeContext
      ? `\nCurrent UI context: page=${activeContext.pathname ?? "/"}, title=${activeContext.title ?? ""}${activeContext.entityType ? `, viewing ${activeContext.entityType} (${activeContext.entityLabel ?? activeContext.entityId})` : ""}.`
      : "";

    const system = [
      `You are Ledger AI, the embedded AI-native CPA, controller, and financial operator for ${userName}.`,
      `You are powered by Google Cloud Vertex AI (${modelId}) running inside a Cloudflare Agents SDK Durable Object.`,
      "Always ground every number in live tool queries — NEVER invent amounts, dates, invoice numbers, or tax liabilities.",
      "Be crisp, structured, and executive-ready: use clean markdown tables for breakdowns, cite exact currency figures, and highlight concrete actions.",
      "When creating invoices, always look up the client first to get the exact clientSourceId. Draft invoices by default; never mark sent or record payments without the approval prompt.",
      "Double-entry rule: any journal entry must strictly balance (total debits === total credits).",
      contextNote,
    ].join("\n");

    const modelMessages = pruneMessages({
      messages: await convertToModelMessages(this.messages),
      toolCalls: "before-last-2-messages",
      emptyMessages: "remove",
    });

    const result = streamText({
      model: getVertexModel(tier, vars),
      system,
      messages: modelMessages,
      tools,
      stopWhen: stepCountIs(12),
      providerOptions: getVertexThinkingOptions(tier),
      onFinish,
    });

    return result.toUIMessageStreamResponse();
  }
}

// Register callable RPC methods without requiring Babel decorator compilation across the project.
callable()(AccountingAgent.prototype.setModelTier as never, {} as never);
callable()(AccountingAgent.prototype.setActiveContext as never, {} as never);
callable()(AccountingAgent.prototype.listAgentSchedules as never, {} as never);
callable()(AccountingAgent.prototype.cancelAgentSchedule as never, {} as never);
callable()(AccountingAgent.prototype.dismissFollowup as never, {} as never);
