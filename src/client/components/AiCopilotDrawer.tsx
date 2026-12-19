/**
 * Obsidian AI Copilot Drawer (`⌘J`).
 *
 * Designed in Lambert Institute's inverted obsidian + phosphor-green aesthetic
 * ("paper and ink carry the records; obsidian and phosphor green are reserved for the agent").
 * Streams real-time responses and tool traces from the Cloudflare Agents SDK AccountingAgent,
 * with Fast (Gemini 4 Helium) / Deep (Gemini 4 Neon) tier switching and inline approval cards
 * for sensitive financial mutations.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  Clock,
  Cpu,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { agentToolFinished, agentToolName, useAgentSession } from "../lib/agent";

const TOOL_LABELS: Record<string, [string, string]> = {
  get_business_profile: ["Reading business profile", "Checked business profile"],
  get_dashboard_summary: ["Pulling dashboard totals", "Read dashboard totals"],
  get_books_health: ["Auditing books health & close checks", "Audited books health"],
  get_cash_forecast: ["Projecting 13-week cash flow", "Built 13-week cash forecast"],
  run_financial_report: ["Running financial report", "Ran financial report"],
  list_records: ["Querying ledger records", "Queried ledger records"],
  get_record: ["Inspecting record detail", "Inspected record"],
  find_duplicate_expenses: ["Scanning for duplicate expenses", "Scanned duplicate expenses"],
  create_client: ["Adding client", "Added client"],
  draft_invoice: ["Drafting invoice", "Drafted invoice"],
  create_expense: ["Logging expense", "Logged expense"],
  create_time_entry: ["Recording time entry", "Recorded time entry"],
  draft_journal_entry: ["Posting balanced journal entry", "Posted journal entry"],
  run_ai_categorization: ["Categorizing expenses with Gemini", "Categorized expenses"],
  draft_collection_email: ["Drafting payment reminder", "Drafted payment reminder"],
  record_invoice_payment: ["Recording invoice payment", "Recorded payment"],
  send_invoice_action: ["Updating invoice status", "Updated invoice"],
  schedule_accounting_followup: ["Scheduling durable follow-up", "Scheduled follow-up"],
};

function approvalSummary(
  name: string,
  input: Record<string, unknown>,
): { title: string; detail: string } {
  if (name === "record_invoice_payment") {
    return {
      title: "Record payment on invoice?",
      detail: `Invoice ${String(input.invoiceSourceId ?? "")} · Amount ${String(input.amount ?? "")} · Date ${String(input.date ?? "")}`,
    };
  }
  if (name === "send_invoice_action") {
    return {
      title: `Run "${String(input.action ?? "update")}" on invoice?`,
      detail: `Invoice ${String(input.invoiceSourceId ?? "")}`,
    };
  }
  if (name === "draft_journal_entry") {
    const lines = Array.isArray(input.lines) ? input.lines.length : 0;
    return {
      title: "Post balanced journal entry?",
      detail: `${String(input.name ?? "Journal entry")} · ${String(input.userEnteredDate ?? "")} · ${lines} lines`,
    };
  }
  return {
    title: `Approve ${name.replaceAll("_", " ")}?`,
    detail: JSON.stringify(input).slice(0, 140),
  };
}

/** Lightweight, XSS-safe Markdown renderer for agent replies (bold, code, lists, tables). */
function AgentMarkdown({ text }: { text: string }) {
  const blocks = useMemo(() => text.trim().split(/\n{2,}/), [text]);

  const renderInline = (line: string): ReactNode[] => {
    const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return tokens.map((tok, i) => {
      if (tok.startsWith("**") && tok.endsWith("**")) {
        return <strong key={i}>{tok.slice(2, -2)}</strong>;
      }
      if (tok.startsWith("`") && tok.endsWith("`")) {
        return <code key={i}>{tok.slice(1, -1)}</code>;
      }
      return tok;
    });
  };

  return (
    <div className="agent-md">
      {blocks.map((block, idx) => {
        const lines = block.split("\n").filter((l) => l.trim().length > 0);
        if (lines.length === 0) return null;

        // Markdown table
        if (lines.length >= 2 && lines[0].includes("|") && /^\|?[\s:|-]+\|?$/.test(lines[1])) {
          const splitRow = (r: string) =>
            r
              .replace(/^\|/, "")
              .replace(/\|$/, "")
              .split("|")
              .map((c) => c.trim());
          const headers = splitRow(lines[0]);
          const bodyRows = lines.slice(2).map(splitRow);
          return (
            <div key={idx} className="agent-md-table-wrap">
              <table className="agent-md-table">
                <thead>
                  <tr>
                    {headers.map((h, hi) => (
                      <th key={hi}>{renderInline(h)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bodyRows.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td key={ci}>{renderInline(cell)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        // Heading
        const heading = /^(#{1,3})\s+(.+)$/.exec(lines[0]);
        if (heading && lines.length === 1) {
          return (
            <div key={idx} className="agent-md-h">
              {renderInline(heading[2])}
            </div>
          );
        }

        // Unordered or ordered list
        if (lines.every((l) => /^([-*•]|\d+\.)\s+/.test(l.trim()))) {
          return (
            <ul key={idx} className="agent-md-list">
              {lines.map((l, li) => (
                <li key={li}>{renderInline(l.trim().replace(/^([-*•]|\d+\.)\s+/, ""))}</li>
              ))}
            </ul>
          );
        }

        return (
          <p key={idx}>
            {lines.map((l, li) => (
              <span key={li}>
                {li > 0 ? <br /> : null}
                {renderInline(l)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

type TranscriptItem =
  | { kind: "text"; text: string }
  | { kind: "approval"; name: string; id: string; input: Record<string, unknown> }
  | {
      kind: "step";
      name: string;
      count: number;
      done: boolean;
      failed: boolean;
      declined: boolean;
    };

function groupParts(parts: Array<Record<string, unknown>>): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  for (const part of parts) {
    if (part.type === "text" && typeof part.text === "string") {
      if (part.text.trim()) items.push({ kind: "text", text: part.text });
      continue;
    }
    const name = agentToolName(part);
    if (!name) continue;
    const approval = part.approval as { id?: string } | undefined;
    if (part.state === "approval-requested" && approval?.id) {
      items.push({
        kind: "approval",
        name,
        id: approval.id,
        input: (part.input ?? {}) as Record<string, unknown>,
      });
      continue;
    }
    const declined = part.state === "output-denied";
    const failed = part.state === "output-error";
    const done = agentToolFinished(part);
    const last = items[items.length - 1];
    if (
      last &&
      last.kind === "step" &&
      last.name === name &&
      !last.failed &&
      !failed &&
      !declined &&
      !last.declined
    ) {
      last.count += 1;
      last.done = last.done && done;
    } else {
      items.push({ kind: "step", name, count: 1, done, failed, declined });
    }
  }
  return items;
}

function startersForPath(pathname: string): string[] {
  if (pathname.startsWith("/invoices")) {
    return [
      "Which invoices are overdue and by how much?",
      "Draft a polite collection reminder for our oldest overdue invoice",
      "Summarize accounts receivable aging by client",
    ];
  }
  if (pathname.startsWith("/expenses") || pathname.startsWith("/banking")) {
    return [
      "Audit uncategorized expenses and possible duplicates",
      "What are our top 5 spending categories this year?",
      "Categorize pending expenses with Gemini now",
    ];
  }
  if (pathname.startsWith("/reports") || pathname.startsWith("/accounting")) {
    return [
      "Run a month-end close readiness check on our books",
      "Explain our YTD Profit & Loss and margin drivers",
      "Verify our trial balance and flag any anomalies",
    ];
  }
  return [
    "Give me a live CFO pulse check and 13-week cash outlook",
    "What needs attention before we close this month's books?",
    "Which clients drove the most revenue this year?",
    "Scan for duplicate expenses and overdue receivables",
  ];
}

export function AiCopilotDrawer({ pathname }: { pathname: string }) {
  const session = useAgentSession();
  const [draft, setDraft] = useState("");
  const threadRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!session?.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") session.setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session]);

  useEffect(() => {
    if (session?.open) {
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [session?.open]);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session?.messages, session?.busy]);

  if (!session || !session.open) return null;

  const starters = startersForPath(pathname);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!draft.trim() || session.busy) return;
    session.ask(draft);
    setDraft("");
  };

  return (
    <>
      <div className="agent-scrim" aria-hidden="true" onClick={() => session.setOpen(false)} />
      <aside className="agent-drawer" aria-label="Ledger AI Copilot">
        <header className="agent-head">
          <div className="agent-title-block">
            <span className={`agent-dot ${session.connected ? "live" : ""}`} />
            <div>
              <div className="agent-title">LEDGER AI</div>
              <div className="agent-sub">
                {session.tier === "pro" ? "Gemini 4 Neon · Deep" : "Gemini 4 Helium · Fast"}
              </div>
            </div>
          </div>

          <div className="agent-head-actions">
            <div className="agent-tier-switch" role="group" aria-label="Model tier">
              <button
                type="button"
                className={session.tier === "fast" ? "active" : ""}
                onClick={() => session.setTier("fast")}
                title="Gemini 4 Helium — fast responses & quick lookups"
              >
                Helium
              </button>
              <button
                type="button"
                className={session.tier === "pro" ? "active" : ""}
                onClick={() => session.setTier("pro")}
                title="Gemini 4 Neon — deep financial reasoning & close audits"
              >
                Neon
              </button>
            </div>
            {session.messages.length > 0 ? (
              <button
                type="button"
                className="agent-icon-btn"
                onClick={session.clear}
                title="Clear conversation"
                aria-label="Clear conversation"
              >
                <RotateCcw size={14} />
              </button>
            ) : null}
            <button
              type="button"
              className="agent-icon-btn"
              onClick={() => session.setOpen(false)}
              title="Close (Esc)"
              aria-label="Close Ledger AI"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {session.pendingFollowups.length > 0 ? (
          <div className="agent-followups">
            {session.pendingFollowups.map((f) => (
              <div key={f.id} className="agent-followup-item">
                <Clock size={13} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="agent-followup-title">{f.title}</div>
                  {f.notes ? <div className="agent-followup-notes">{f.notes}</div> : null}
                </div>
                <button
                  type="button"
                  className="agent-icon-btn"
                  onClick={() => session.dismissFollowup(f.id)}
                  aria-label="Dismiss reminder"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <div className="agent-thread" ref={threadRef}>
          {session.messages.length === 0 ? (
            <div className="agent-empty">
              <div className="agent-empty-kicker">
                <Cpu size={13} /> VERTEX AI · CLOUDFLARE AGENTS
              </div>
              <h3>Ask anything about your books.</h3>
              <p>
                Connected directly to your live general ledger, reports, receivables, and bank feed.
                Sensitive financial postings always pause for your approval.
              </p>
              <div className="agent-starters">
                {starters.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="agent-starter"
                    onClick={() => session.ask(s)}
                  >
                    <Sparkles size={12} />
                    <span>{s}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            session.messages.map((msg) => {
              const parts = (msg.parts ?? []) as Array<Record<string, unknown>>;
              if (msg.role === "user") {
                const text = parts
                  .filter((p) => p.type === "text" && typeof p.text === "string")
                  .map((p) => String(p.text))
                  .join("\n");
                return (
                  <div key={msg.id} className="agent-msg agent-msg--user">
                    <div className="agent-msg-role">YOU</div>
                    <div className="agent-msg-body">{text}</div>
                  </div>
                );
              }
              const items = groupParts(parts);
              return (
                <div key={msg.id} className="agent-msg agent-msg--assistant">
                  <div className="agent-msg-role">LEDGER AI</div>
                  <div className="agent-msg-stack">
                    {items.map((item, idx) => {
                      if (item.kind === "text") {
                        return <AgentMarkdown key={idx} text={item.text} />;
                      }
                      if (item.kind === "approval") {
                        const info = approvalSummary(item.name, item.input);
                        return (
                          <div key={item.id} className="agent-approve" role="group">
                            <div className="agent-approve-head">
                              <AlertTriangle size={14} /> APPROVAL REQUIRED
                            </div>
                            <div className="agent-approve-title">{info.title}</div>
                            <div className="agent-approve-detail">{info.detail}</div>
                            <div className="agent-approve-actions">
                              <button
                                type="button"
                                className="agent-approve-yes"
                                onClick={() => session.decide(item.id, true)}
                              >
                                <Check size={13} /> Approve
                              </button>
                              <button
                                type="button"
                                className="agent-approve-no"
                                onClick={() => session.decide(item.id, false)}
                              >
                                Decline
                              </button>
                            </div>
                          </div>
                        );
                      }
                      const [runningLbl, doneLbl] = TOOL_LABELS[item.name] ?? [
                        `Running ${item.name}`,
                        `Ran ${item.name}`,
                      ];
                      return (
                        <div
                          key={idx}
                          className={`agent-step ${item.failed ? "is-fail" : item.declined ? "is-declined" : item.done ? "is-done" : "is-running"}`}
                        >
                          <span className="agent-step-mark">
                            {item.failed ? "!" : item.declined ? "×" : item.done ? "✓" : "›"}
                          </span>
                          <span>
                            {item.declined
                              ? `Declined: ${doneLbl}`
                              : item.done
                                ? doneLbl
                                : runningLbl}
                            {item.count > 1 ? ` ×${item.count}` : ""}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}

          {session.busy ? (
            <div className="agent-thinking">
              <span className="agent-cursor" /> Analyzing live ledger…
            </div>
          ) : null}

          {session.error ? (
            <div className="agent-error" role="alert">
              <AlertTriangle size={14} />
              <span>{session.error}</span>
            </div>
          ) : null}
        </div>

        <form className="agent-composer" onSubmit={submit}>
          <textarea
            ref={inputRef}
            className="agent-input"
            rows={2}
            placeholder="Ask about P&L, cash runway, draft an invoice, or check close readiness…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="agent-composer-foot">
            <span className="agent-hint">⌘J toggle · Enter to send</span>
            {session.busy ? (
              <button type="button" className="agent-send is-stop" onClick={session.stop}>
                <Square size={12} /> Stop
              </button>
            ) : (
              <button type="submit" className="agent-send" disabled={!draft.trim()}>
                <ArrowUp size={14} /> Ask
              </button>
            )}
          </div>
        </form>
      </aside>
    </>
  );
}
