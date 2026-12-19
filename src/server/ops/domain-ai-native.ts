/**
 * AI-Native Financial Intelligence Ops (/api/ai/*).
 *
 * Exposes Vertex AI status, continuous month-end close readiness, 13-week rolling cash forecast,
 * grounded CFO briefs, AI close audits, report explainers, natural-language ledger capture, and
 * collection email drafts.
 */
import { z } from "zod";
import {
  computeCashForecast,
  computeCloseReadiness,
  draftOverdueCollectionEmail,
  explainFinancialReport,
  generateCfoBrief,
  generateCloseAudit,
  getLatestCfoBrief,
  parseNaturalLanguageCapture,
} from "../ai/intelligence";
import { getVertexSummary, vertexProblem } from "../ai/vertex";
import { baseReportType, KNOWN_REPORT_TYPES, runReport } from "../repositories/reports";
import { clientFilterOf } from "./record-scope";
import { defineOp, OpError } from "./types";
import type { OpContext } from "./types";

function requireBusinessWide(ctx: OpContext): void {
  if (clientFilterOf(ctx)) {
    throw new OpError(
      403,
      "This financial intelligence view covers the full business, and your client access is limited",
    );
  }
}

function asAiError(err: unknown): OpError {
  if (err instanceof OpError) return err;
  const status =
    typeof (err as { status?: unknown })?.status === "number"
      ? Number((err as { status: number }).status)
      : null;
  const msg = err instanceof Error ? err.message : String(err);
  if (status === 404) return new OpError(404, msg);
  if (/Vertex AI is not configured/i.test(msg)) return new OpError(503, msg);
  return new OpError(502, msg);
}

/** GET /api/ai/status: Vertex AI & Cloudflare Agents SDK readiness. */
export const aiStatus = defineOp({
  access: "session",
  run: (ctx) => {
    const summary = getVertexSummary(ctx.env.vars);
    return {
      ...summary,
      problem: vertexProblem(ctx.env.vars),
      agentAvailable: summary.configured,
    };
  },
});

export const CurrencyQueryInput = z.object({
  currency: z.string().trim().max(10).optional(),
});

/** GET /api/ai/close-readiness: deterministic books health & continuous close exceptions. */
export const closeReadiness = defineOp({
  access: "session",
  input: CurrencyQueryInput,
  run: (ctx, input) => {
    requireBusinessWide(ctx);
    return computeCloseReadiness({ db: ctx.db, sqlite: ctx.sqlite }, input.currency || undefined);
  },
});

export const CashForecastInput = z.object({
  weeks: z.number().int().min(4).max(26).optional(),
  currency: z.string().trim().max(10).optional(),
});

/** GET /api/ai/cash-forecast: 13-week rolling cash flow projection. */
export const cashForecast = defineOp({
  access: "session",
  input: CashForecastInput,
  run: (ctx, input) => {
    requireBusinessWide(ctx);
    return computeCashForecast(
      { db: ctx.db, sqlite: ctx.sqlite },
      input.weeks ?? 13,
      input.currency || undefined,
    );
  },
});

/** GET /api/ai/brief: returns the latest cached CFO brief (or null if never generated). */
export const getBrief = defineOp({
  access: "session",
  run: (ctx) => {
    requireBusinessWide(ctx);
    return {
      brief: getLatestCfoBrief(ctx.sqlite),
      vertex: getVertexSummary(ctx.env.vars),
    };
  },
});

export const GenerateBriefInput = z.object({
  tier: z.enum(["fast", "pro"]).optional(),
  focus: z.string().trim().max(400).optional(),
  currency: z.string().trim().max(10).optional(),
});

/** POST /api/ai/brief: generates and caches a grounded CFO brief using Gemini 4. */
export const createBrief = defineOp({
  access: "session",
  input: GenerateBriefInput,
  run: async (ctx, input) => {
    requireBusinessWide(ctx);
    try {
      const brief = await generateCfoBrief(
        {
          db: ctx.db,
          sqlite: ctx.sqlite,
          recordEvent: ctx.services.recordEvent,
        },
        {
          tier: input.tier ?? "pro",
          focus: input.focus || undefined,
          currency: input.currency || undefined,
        },
      );
      return { brief };
    } catch (err) {
      throw asAiError(err);
    }
  },
});

export const CloseAuditInput = z.object({
  tier: z.enum(["fast", "pro"]).optional(),
  currency: z.string().trim().max(10).optional(),
});

/** POST /api/ai/close-audit: AI month-end close action plan & balanced adjusting entries. */
export const closeAudit = defineOp({
  access: "session",
  input: CloseAuditInput,
  run: async (ctx, input) => {
    requireBusinessWide(ctx);
    try {
      return await generateCloseAudit(
        { db: ctx.db, sqlite: ctx.sqlite },
        { tier: input.tier ?? "pro", currency: input.currency || undefined },
      );
    } catch (err) {
      throw asAiError(err);
    }
  },
});

export const ExplainReportInput = z.object({
  type: z.string().trim().min(1).max(100),
  start: z.string().trim().max(40).optional(),
  end: z.string().trim().max(40).optional(),
  asOf: z.string().trim().max(40).optional(),
  currency: z.string().trim().max(10).optional(),
  method: z.string().trim().max(20).optional(),
  compare: z.string().trim().max(40).optional(),
  account: z.string().trim().max(300).optional(),
  question: z.string().trim().max(400).optional(),
  tier: z.enum(["fast", "pro"]).optional(),
});

/** POST /api/ai/explain-report: AI variance & margin commentary for any Freshbos report. */
export const explainReport = defineOp({
  access: "session",
  input: ExplainReportInput,
  run: async (ctx, input) => {
    requireBusinessWide(ctx);
    if (!KNOWN_REPORT_TYPES.has(baseReportType(input.type))) {
      throw new OpError(404, `Unknown report type: ${input.type}`);
    }
    try {
      const report = runReport(ctx.db, input.type, {
        start: input.start,
        end: input.end,
        asOf: input.asOf,
        currency: input.currency,
        method: input.method,
        compare: input.compare,
        account: input.account,
      });
      return await explainFinancialReport(report, {
        tier: input.tier ?? "pro",
        question: input.question || undefined,
      });
    } catch (err) {
      throw asAiError(err);
    }
  },
});

export const CaptureInput = z.object({
  text: z.string().trim().min(3).max(4000),
  tier: z.enum(["fast", "pro"]).optional(),
});

/** POST /api/ai/capture: natural-language bookkeeping capture -> editable structured proposal. */
export const capture = defineOp({
  access: "session",
  input: CaptureInput,
  run: async (ctx, input) => {
    try {
      return await parseNaturalLanguageCapture({ db: ctx.db, sqlite: ctx.sqlite }, input.text, {
        tier: input.tier ?? "fast",
      });
    } catch (err) {
      throw asAiError(err);
    }
  },
});

export const CollectionEmailInput = z.object({
  invoiceSourceId: z.string().trim().min(1).max(200),
  tone: z.enum(["friendly", "firm", "final"]).optional(),
});

/** POST /api/ai/collection-email: AI-drafted overdue invoice follow-up email. */
export const collectionEmail = defineOp({
  access: "session",
  input: CollectionEmailInput,
  run: async (ctx, input) => {
    try {
      return await draftOverdueCollectionEmail(
        { db: ctx.db, sqlite: ctx.sqlite },
        input.invoiceSourceId,
        input.tone ?? "friendly",
      );
    } catch (err) {
      throw asAiError(err);
    }
  },
});
