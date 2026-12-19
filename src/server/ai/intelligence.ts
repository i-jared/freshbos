/**
 * AI-Native Accounting Intelligence Engine.
 *
 * Combines exact, deterministic SQLite ledger calculations (zero hallucinated numbers) with
 * Google Cloud Vertex AI Gemini 4 Helium (fast) and Gemini 4 Neon (deep reasoning):
 *
 *   1. Continuous Books Health & Month-End Close Readiness (Campfire / Digits / Puzzle style)
 *   2. 13-Week Rolling Cash Flow & Runway Forecast (Mercury / Puzzle style)
 *   3. Executive CFO Brief (grounded live narrative + action plan, cached in app_events)
 *   4. AI Close Audit (prioritized close actions + balanced adjusting journal proposals)
 *   5. Financial Report Explainer (variance, margin drivers & tax commentary for any report)
 *   6. Natural-Language Ledger Capture (Ramp / Xero JAX quick capture -> structured proposal)
 *   7. Overdue Invoice Collection Email Drafter
 */
import type { DatabaseClient, SqliteDatabase } from "../../db/client";
import {
  bankConnections,
  bankTransactions,
  bills,
  billVendors,
  clients,
  expenseAttachments,
  expenseCategories,
  expenses,
  invoices,
  items,
  journalEntryAccounts,
  projects,
  recurringExpenses,
  recurringProfiles,
  taxes,
  timeEntries,
} from "../../db/schema";
import { fiscalYearOf, fiscalYearRange } from "../../shared/fiscal-year";
import { currencyDecimals, formatMinor, parseMinor } from "../../shared/money";
import { daysOverdue, isReceivableInvoice } from "../../shared/receivables";
import { businessToday, loadReportBusinessInfo } from "../repositories/business-info";
import { expenseDuplicateGroups } from "../repositories/expense-duplicates";
import { runReport, summarizeUnbilledTime } from "../repositories/reports";
import type { Report } from "../repositories/reports";
import { readSettings } from "../settings-store";
import { countPendingExpenses, loadCategoryOptions, suggestionCounts } from "./categorize";
import { generateVertexJson } from "./vertex";
import type { VertexModelTier } from "./vertex";

type Deps = { db: DatabaseClient; sqlite: SqliteDatabase };

export type CloseCheckSeverity = "pass" | "warn" | "action";

export type CloseCheck = {
  id: string;
  title: string;
  severity: CloseCheckSeverity;
  count: number;
  amount: string | null;
  summary: string;
  href: string;
  actionLabel: string;
};

export type BooksMetrics = {
  currency: string;
  today: string;
  periodStart: string;
  periodEnd: string;
  ytdRevenue: number;
  ytdExpenses: number;
  ytdNetProfit: number;
  profitMarginPct: number | null;
  cashOnHand: number;
  accountsReceivable: number;
  overdueReceivable: number;
  accountsPayable: number;
  overduePayable: number;
  monthlyBurnRate: number;
  monthlyNetCashFlow: number;
  runwayMonths: number | null;
  financialLockDate: string | null;
};

export type CloseReadinessReport = {
  score: number;
  grade: "Close-Ready" | "Minor Cleanup" | "Needs Attention";
  generatedAt: string;
  currency: string;
  checks: CloseCheck[];
  metrics: BooksMetrics;
  topOverdueInvoices: Array<{
    sourceId: string;
    invoiceNumber: string;
    clientName: string;
    dueDate: string;
    daysOverdue: number;
    outstanding: number;
    currency: string;
  }>;
};

export type CashForecastWeek = {
  weekIndex: number;
  weekStart: string;
  weekEnd: string;
  label: string;
  scheduledInflows: number;
  recurringInflows: number;
  scheduledOutflows: number;
  recurringOutflows: number;
  estimatedOperatingSpend: number;
  totalInflows: number;
  totalOutflows: number;
  netCashFlow: number;
  endingCash: number;
  highlights: string[];
};

export type CashForecastReport = {
  currency: string;
  generatedAt: string;
  startingCash: number;
  endingCash13w: number;
  lowestCashBalance: number;
  lowestCashWeekLabel: string;
  avgWeeklyNet: number;
  avgWeeklyOperatingSpend: number;
  overdueCollectible: number;
  runwayMonths: number | null;
  weeks: CashForecastWeek[];
};

export type CfoBrief = {
  headline: string;
  executiveSummary: string;
  highlights: Array<{
    kind: "positive" | "risk" | "opportunity";
    title: string;
    detail: string;
    metric?: string;
  }>;
  recommendedActions: Array<{
    priority: "high" | "medium" | "low";
    title: string;
    rationale: string;
    href: string;
  }>;
  model: string;
  tier: VertexModelTier;
  generatedAt: string;
  currency: string;
};

export type CloseAuditResult = {
  summary: string;
  closeStatus: "ready" | "needs_review" | "blocked";
  steps: Array<{
    priority: number;
    title: string;
    detail: string;
    href: string;
    estimatedImpact?: string;
  }>;
  suggestedJournalEntries: Array<{
    name: string;
    date: string;
    description: string;
    rationale: string;
    lines: Array<{
      accountName: string;
      debit: number;
      credit: number;
      memo: string;
    }>;
  }>;
  model: string;
  generatedAt: string;
};

export type ReportExplanation = {
  headline: string;
  summary: string;
  keyDrivers: Array<{ label: string; insight: string; direction: "up" | "down" | "flat" }>;
  watchItems: string[];
  taxAndCashNotes: string;
  model: string;
  generatedAt: string;
};

export type CapturedProposal = {
  kind: "expense" | "invoice" | "estimate" | "bill" | "time_entry" | "journal_entry" | "client";
  confidence: number;
  summary: string;
  warnings: string[];
  payload: Record<string, unknown>;
  model: string;
};

export type CollectionEmailDraft = {
  invoiceSourceId: string;
  invoiceNumber: string;
  clientName: string;
  toEmail: string | null;
  subject: string;
  body: string;
  tone: "friendly" | "firm" | "final";
  model: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function addDaysIso(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

function addFrequencyIso(isoDate: string, freq: string | null | undefined): string | null {
  const f = (freq ?? "").trim().toLowerCase();
  if (!f) return null;
  const m = /^(\d+)?\s*(d|day|days|w|wk|week|weeks|m|mo|month|months|y|yr|year|years)$/.exec(f);
  if (!m) {
    if (f === "weekly") return addDaysIso(isoDate, 7);
    if (f === "biweekly" || f === "fortnightly") return addDaysIso(isoDate, 14);
    if (f === "monthly") return addMonthsIso(isoDate, 1);
    if (f === "quarterly") return addMonthsIso(isoDate, 3);
    if (f === "yearly" || f === "annually") return addMonthsIso(isoDate, 12);
    return null;
  }
  const count = Math.max(1, Number(m[1] ?? "1") || 1);
  const unit = m[2][0];
  if (unit === "d") return addDaysIso(isoDate, count);
  if (unit === "w") return addDaysIso(isoDate, count * 7);
  if (unit === "m") return addMonthsIso(isoDate, count);
  if (unit === "y") return addMonthsIso(isoDate, count * 12);
  return null;
}

function addMonthsIso(isoDate: string, months: number): string {
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const maxDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, maxDay));
  return d.toISOString().slice(0, 10);
}

function parseReportCellNumber(cell: string | number | undefined): number {
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : 0;
  if (typeof cell !== "string") return 0;
  const cleaned = cell.replaceAll(/[^0-9.-]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function formatMoneyStr(amount: number, currency: string): string {
  const decimals = currencyDecimals(currency);
  const minor = parseMinor(round2(amount), decimals);
  const plain = formatMinor(minor, decimals);
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(Number(plain));
  } catch {
    // Not an ISO 4217 code Intl knows: fall back to the plain amount and code.
    return `${plain} ${currency}`;
  }
}

/** Pulls exact headline KPIs from live ledger reports + accounts. */
export function computeBooksMetrics(db: DatabaseClient, currencyOverride?: string): BooksMetrics {
  const info = loadReportBusinessInfo(db);
  const currency = (currencyOverride || info.baseCurrency || "USD").toUpperCase();
  const today = businessToday(info);
  const fiscalYear = fiscalYearOf(today, info.fiscalYearStartMonth);
  const range = fiscalYearRange(fiscalYear, info.fiscalYearStartMonth);

  const pl = runReport(db, "profit-loss", {
    start: range.start,
    end: today,
    currency,
    method: "accrual",
  });
  const bs = runReport(db, "balance-sheet", {
    asOf: today,
    currency,
    method: "accrual",
  });

  const findRowVal = (report: Report, pattern: RegExp): number => {
    for (let i = report.rows.length - 1; i >= 0; i--) {
      const row = report.rows[i];
      if (pattern.test(row.label)) {
        const lastCell = row.cells[row.cells.length - 1];
        return parseReportCellNumber(lastCell);
      }
    }
    return 0;
  };

  const ytdRevenue = findRowVal(pl, /^(total income|total revenue|gross income|income)$/i);
  const ytdExpenses = findRowVal(pl, /^(total expenses|total operating expenses|expenses)$/i);
  const ytdNetProfit =
    findRowVal(pl, /^(net income|net profit)/i) || round2(ytdRevenue - ytdExpenses);
  const profitMarginPct = ytdRevenue > 0 ? round2((ytdNetProfit / ytdRevenue) * 100) : null;

  // Cash on hand: prefer live bank connection balances when present, else Balance Sheet cash lines
  const bankConns = db
    .select()
    .from(bankConnections)
    .all()
    .filter((b) => (b.currencyCode || currency).toUpperCase() === currency);
  let cashOnHand = 0;
  if (bankConns.some((b) => b.balance !== null && b.balance !== "")) {
    cashOnHand = round2(
      bankConns.reduce((sum, b) => {
        const bal = num(b.balance);
        // Credit card balances represent liabilities, not cash assets.
        const isCredit = /credit/i.test(b.accountType ?? "");
        return sum + (isCredit ? 0 : bal);
      }, 0),
    );
  } else {
    const cashRows = bs.rows.filter(
      (r) =>
        r.kind !== "section" &&
        r.kind !== "total" &&
        /\b(cash|checking|savings|bank|petty cash|undeposited)\b/i.test(r.label),
    );
    cashOnHand = round2(
      cashRows.reduce((sum, r) => sum + parseReportCellNumber(r.cells[r.cells.length - 1]), 0),
    );
  }

  // Open AR & Overdue AR
  const allInvoices = db
    .select()
    .from(invoices)
    .all()
    .filter(
      (inv) =>
        (inv.visibilityState ?? 0) !== 1 &&
        (inv.currencyCode || currency).toUpperCase() === currency,
    );
  let accountsReceivable = 0;
  let overdueReceivable = 0;
  for (const inv of allInvoices) {
    if (!isReceivableInvoice(inv)) continue;
    const owed = Math.max(0, num(inv.outstanding));
    if (owed <= 0) continue;
    accountsReceivable += owed;
    if (daysOverdue(inv, today) > 0) overdueReceivable += owed;
  }

  // Open AP & Overdue AP
  const allBills = db
    .select()
    .from(bills)
    .all()
    .filter(
      (b) =>
        (b.visibilityState ?? 0) === 0 &&
        (b.currencyCode || currency).toUpperCase() === currency &&
        !/^(paid|void|deleted)$/i.test(b.status ?? ""),
    );
  let accountsPayable = 0;
  let overduePayable = 0;
  for (const b of allBills) {
    const owed =
      b.outstandingAmount !== null && b.outstandingAmount !== ""
        ? Math.max(0, num(b.outstandingAmount))
        : Math.max(0, num(b.amount) - num(b.paidAmount));
    if (owed <= 0) continue;
    accountsPayable += owed;
    if (b.dueDate && b.dueDate.slice(0, 10) < today) overduePayable += owed;
  }

  // Trailing 90-day burn & net cash flow
  const start90 = addDaysIso(today, -90);
  const pl90 = runReport(db, "profit-loss", {
    start: start90,
    end: today,
    currency,
    method: "cash",
  });
  const rev90 = findRowVal(pl90, /^(total income|total revenue|gross income|income)$/i);
  const exp90 = findRowVal(pl90, /^(total expenses|total operating expenses|expenses)$/i);
  const monthlyBurnRate = round2(exp90 / 3);
  const monthlyNetCashFlow = round2((rev90 - exp90) / 3);
  const runwayMonths =
    monthlyNetCashFlow < 0 && cashOnHand > 0
      ? round2(cashOnHand / Math.abs(monthlyNetCashFlow))
      : null;

  const settings = readSettings(db) as Record<string, unknown>;
  const acctSettings = isRecord(settings.accounting) ? settings.accounting : {};
  const financialLockDate =
    typeof acctSettings.financialLockDate === "string" && acctSettings.financialLockDate.trim()
      ? acctSettings.financialLockDate.trim()
      : null;

  return {
    currency,
    today,
    periodStart: range.start,
    periodEnd: today,
    ytdRevenue: round2(ytdRevenue),
    ytdExpenses: round2(ytdExpenses),
    ytdNetProfit: round2(ytdNetProfit),
    profitMarginPct,
    cashOnHand: round2(cashOnHand),
    accountsReceivable: round2(accountsReceivable),
    overdueReceivable: round2(overdueReceivable),
    accountsPayable: round2(accountsPayable),
    overduePayable: round2(overduePayable),
    monthlyBurnRate,
    monthlyNetCashFlow,
    runwayMonths,
    financialLockDate,
  };
}

/**
 * Continuous Books Health & Month-End Close Readiness engine.
 * Audits every exception across expenses, banking, AR, AP, time tracking, and trial balance.
 */
export function computeCloseReadiness(deps: Deps, currencyOverride?: string): CloseReadinessReport {
  const { db, sqlite } = deps;
  const metrics = computeBooksMetrics(db, currencyOverride);
  const { currency, today } = metrics;
  const checks: CloseCheck[] = [];
  let penalty = 0;

  // 1. Uncategorized expenses
  const { uncategorizedIds } = loadCategoryOptions(db);
  const activeExpenses = db
    .select()
    .from(expenses)
    .all()
    .filter((e) => (e.visibilityState ?? 0) === 0);
  const uncategorized = activeExpenses.filter(
    (e) =>
      !e.categorySourceId || !e.categorySourceId.trim() || uncategorizedIds.has(e.categorySourceId),
  );
  const uncatTotal = round2(uncategorized.reduce((s, e) => s + Math.abs(num(e.amount)), 0));
  const pendingAi = countPendingExpenses(deps);
  if (uncategorized.length > 0) {
    penalty += Math.min(20, 5 + uncategorized.length * 2);
    checks.push({
      id: "uncategorized_expenses",
      title: "Uncategorized expenses",
      severity: "action",
      count: uncategorized.length,
      amount: formatMoneyStr(uncatTotal, currency),
      summary: `${uncategorized.length} expense${uncategorized.length === 1 ? "" : "s"} (${formatMoneyStr(uncatTotal, currency)}) need a category${pendingAi > 0 ? ` — ${pendingAi} ready for Gemini auto-coding` : ""}.`,
      href: "/expenses",
      actionLabel: "Review expenses",
    });
  } else {
    checks.push({
      id: "uncategorized_expenses",
      title: "Expense categorization",
      severity: "pass",
      count: 0,
      amount: null,
      summary: "Every active expense is assigned to an account category.",
      href: "/expenses",
      actionLabel: "View expenses",
    });
  }

  // 2. AI Suggestions waiting for review
  const counts = suggestionCounts(sqlite);
  const waitingReview = counts.suggested + counts.none;
  if (waitingReview > 0) {
    penalty += Math.min(8, 3 + waitingReview);
    checks.push({
      id: "ai_review_queue",
      title: "AI categorization suggestions",
      severity: "warn",
      count: waitingReview,
      amount: null,
      summary: `${waitingReview} low-confidence expense suggestion${waitingReview === 1 ? "" : "s"} waiting for quick approval.`,
      href: "/settings/ai",
      actionLabel: "Review queue",
    });
  }

  // 3. Unmatched bank transactions
  const allBankTx = db.select().from(bankTransactions).all();
  const unmatchedBank = allBankTx.filter(
    (tx) =>
      !tx.matchedExpenseSourceId &&
      !/^(matched|reconciled|excluded|ignored|transfer)$/i.test(tx.status ?? ""),
  );
  const unmatchedTotal = round2(unmatchedBank.reduce((s, tx) => s + Math.abs(num(tx.amount)), 0));
  if (unmatchedBank.length > 0) {
    penalty += Math.min(18, 4 + unmatchedBank.length * 2);
    checks.push({
      id: "unmatched_bank_transactions",
      title: "Unreconciled bank feed items",
      severity: "action",
      count: unmatchedBank.length,
      amount: formatMoneyStr(unmatchedTotal, currency),
      summary: `${unmatchedBank.length} bank transaction${unmatchedBank.length === 1 ? "" : "s"} (${formatMoneyStr(unmatchedTotal, currency)}) are not matched or reconciled yet.`,
      href: "/banking/reconcile",
      actionLabel: "Reconcile bank",
    });
  } else if (allBankTx.length > 0) {
    checks.push({
      id: "unmatched_bank_transactions",
      title: "Bank feed reconciliation",
      severity: "pass",
      count: 0,
      amount: null,
      summary: "All imported bank transactions are matched or reconciled.",
      href: "/banking/reconcile",
      actionLabel: "View reconciliation",
    });
  }

  // 4. Potential duplicate expenses
  const dupes = expenseDuplicateGroups(deps);
  if (dupes.length > 0) {
    penalty += Math.min(12, 4 + dupes.length * 3);
    checks.push({
      id: "duplicate_expenses",
      title: "Possible duplicate expenses",
      severity: "warn",
      count: dupes.length,
      amount: null,
      summary: `${dupes.length} group${dupes.length === 1 ? "" : "s"} of look-alike expenses detected — verify before closing the period.`,
      href: "/expenses",
      actionLabel: "Inspect duplicates",
    });
  }

  // 5. Missing receipts on material expenses (>= 75)
  const attachedExpenseIds = new Set(
    db
      .select({ expenseSourceId: expenseAttachments.expenseSourceId })
      .from(expenseAttachments)
      .all()
      .map((a) => a.expenseSourceId),
  );
  const missingReceipts = activeExpenses.filter(
    (e) => Math.abs(num(e.amount)) >= 75 && !e.hasReceipt && !attachedExpenseIds.has(e.sourceId),
  );
  const missingReceiptsTotal = round2(
    missingReceipts.reduce((s, e) => s + Math.abs(num(e.amount)), 0),
  );
  if (missingReceipts.length > 0) {
    penalty += Math.min(10, 2 + missingReceipts.length);
    checks.push({
      id: "missing_receipts",
      title: "Receipts missing on larger expenses",
      severity: "warn",
      count: missingReceipts.length,
      amount: formatMoneyStr(missingReceiptsTotal, currency),
      summary: `${missingReceipts.length} expense${missingReceipts.length === 1 ? "" : "s"} of 75 or more (${formatMoneyStr(missingReceiptsTotal, currency)}) have no receipt attached.`,
      href: "/expenses",
      actionLabel: "Attach receipts",
    });
  }

  // 6. Overdue invoices & AR aging
  const clientById = new Map(
    db
      .select()
      .from(clients)
      .all()
      .map((c) => [
        c.sourceId,
        c.organization || `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || "Client",
      ]),
  );
  const overdueInvoices = db
    .select()
    .from(invoices)
    .all()
    .filter((inv) => (inv.visibilityState ?? 0) !== 1 && isReceivableInvoice(inv))
    .map((inv) => ({
      sourceId: inv.sourceId,
      invoiceNumber: inv.invoiceNumber || inv.sourceId,
      clientName:
        inv.organization ||
        (inv.clientSourceId ? clientById.get(inv.clientSourceId) : null) ||
        `${inv.firstName ?? ""} ${inv.lastName ?? ""}`.trim() ||
        "Client",
      dueDate: inv.dueDate || "",
      daysOverdue: daysOverdue(inv, today),
      outstanding: round2(Math.max(0, num(inv.outstanding))),
      currency: (inv.currencyCode || currency).toUpperCase(),
    }))
    .filter((inv) => inv.daysOverdue > 0 && inv.outstanding > 0)
    .sort((a, b) => b.outstanding - a.outstanding);

  if (overdueInvoices.length > 0) {
    penalty += Math.min(14, 4 + overdueInvoices.length * 2);
    checks.push({
      id: "overdue_receivables",
      title: "Overdue invoices",
      severity: "action",
      count: overdueInvoices.length,
      amount: formatMoneyStr(metrics.overdueReceivable, currency),
      summary: `${overdueInvoices.length} invoice${overdueInvoices.length === 1 ? "" : "s"} past due, totaling ${formatMoneyStr(metrics.overdueReceivable, currency)}.`,
      href: "/invoices",
      actionLabel: "Follow up",
    });
  } else {
    checks.push({
      id: "overdue_receivables",
      title: "Accounts receivable health",
      severity: "pass",
      count: 0,
      amount: null,
      summary: "No overdue client invoices right now.",
      href: "/invoices",
      actionLabel: "View invoices",
    });
  }

  // 7. Overdue unpaid bills (AP)
  const overdueBills = db
    .select()
    .from(bills)
    .all()
    .filter(
      (b) =>
        (b.visibilityState ?? 0) === 0 &&
        !/^(paid|void|deleted)$/i.test(b.status ?? "") &&
        b.dueDate &&
        b.dueDate.slice(0, 10) < today,
    );
  if (overdueBills.length > 0) {
    penalty += Math.min(10, 3 + overdueBills.length * 2);
    checks.push({
      id: "overdue_payables",
      title: "Overdue vendor bills",
      severity: "action",
      count: overdueBills.length,
      amount: formatMoneyStr(metrics.overduePayable, currency),
      summary: `${overdueBills.length} vendor bill${overdueBills.length === 1 ? "" : "s"} past due (${formatMoneyStr(metrics.overduePayable, currency)}).`,
      href: "/bills",
      actionLabel: "Pay bills",
    });
  }

  // 8. Stale draft invoices (> 7 days old)
  const staleCutoff = addDaysIso(today, -7);
  const staleDrafts = db
    .select()
    .from(invoices)
    .all()
    .filter(
      (inv) =>
        (inv.visibilityState ?? 0) === 0 &&
        /draft/i.test(inv.displayStatus || inv.status || "") &&
        (inv.createDate ?? "").slice(0, 10) <= staleCutoff,
    );
  if (staleDrafts.length > 0) {
    const staleTotal = round2(staleDrafts.reduce((s, i) => s + num(i.amount), 0));
    penalty += Math.min(6, 2 + staleDrafts.length);
    checks.push({
      id: "stale_draft_invoices",
      title: "Draft invoices waiting over a week",
      severity: "warn",
      count: staleDrafts.length,
      amount: formatMoneyStr(staleTotal, currency),
      summary: `${staleDrafts.length} draft invoice${staleDrafts.length === 1 ? "" : "s"} (${formatMoneyStr(staleTotal, currency)}) have been waiting more than a week.`,
      href: "/invoices",
      actionLabel: "Review drafts",
    });
  }

  // 9. Unbilled billable time
  const unbilled = summarizeUnbilledTime(db, {});
  const unbilledHours = round2(unbilled.totalHours);
  const unbilledAmt = round2(num(unbilled.billableAmount));
  if (unbilledHours > 0) {
    checks.push({
      id: "unbilled_time",
      title: "Unbilled billable time",
      severity: "warn",
      count: Math.round(unbilledHours * 10) / 10,
      amount: unbilledAmt > 0 ? formatMoneyStr(unbilledAmt, currency) : null,
      summary: `${unbilledHours} billable hour${unbilledHours === 1 ? "" : "s"}${unbilledAmt > 0 ? ` (${formatMoneyStr(unbilledAmt, currency)})` : ""} ready to add to client invoices.`,
      href: "/time-tracking",
      actionLabel: "Bill time",
    });
  }

  // 10. Double-entry Trial Balance verification
  const tb = runReport(db, "trial-balance", { asOf: today, currency });
  const totalRow = [...tb.rows]
    .reverse()
    .find((r) => r.kind === "total" || /^total/i.test(r.label));
  // Trial balance cells are [account type, debit, credit].
  const debitTotal = totalRow ? parseReportCellNumber(totalRow.cells[1]) : 0;
  const creditTotal = totalRow ? parseReportCellNumber(totalRow.cells[2]) : 0;
  const imbalance = round2(Math.abs(debitTotal - creditTotal));
  if (imbalance > 0.01) {
    penalty += 25;
    checks.push({
      id: "trial_balance_check",
      title: "Trial balance out of balance",
      severity: "action",
      count: 1,
      amount: formatMoneyStr(imbalance, currency),
      summary: `Debits (${formatMoneyStr(debitTotal, currency)}) and credits (${formatMoneyStr(creditTotal, currency)}) differ by ${formatMoneyStr(imbalance, currency)}.`,
      href: "/reports/trial-balance",
      actionLabel: "Inspect trial balance",
    });
  } else {
    checks.push({
      id: "trial_balance_check",
      title: "Double-entry ledger balanced",
      severity: "pass",
      count: 0,
      amount: null,
      summary: `Trial balance debits and credits match (${formatMoneyStr(debitTotal, currency)}).`,
      href: "/reports/trial-balance",
      actionLabel: "View trial balance",
    });
  }

  // 11. Financial lock date status
  checks.push({
    id: "period_lock_status",
    title: "Financial lock date",
    severity: metrics.financialLockDate ? "pass" : "warn",
    count: metrics.financialLockDate ? 0 : 1,
    amount: null,
    summary: metrics.financialLockDate
      ? `Books are locked through ${metrics.financialLockDate} to protect closed periods.`
      : "No financial lock date set yet — lock completed months after close to prevent accidental edits.",
    href: "/accounting",
    actionLabel: "Manage close",
  });
  if (!metrics.financialLockDate) penalty += 4;

  const score = Math.max(0, Math.min(100, 100 - penalty));
  const grade = score >= 85 ? "Close-Ready" : score >= 60 ? "Minor Cleanup" : "Needs Attention";

  // Sort: action first, then warn, then pass
  const order: Record<CloseCheckSeverity, number> = { action: 0, warn: 1, pass: 2 };
  checks.sort((a, b) => order[a.severity] - order[b.severity]);

  return {
    score,
    grade,
    generatedAt: new Date().toISOString(),
    currency,
    checks,
    metrics,
    topOverdueInvoices: overdueInvoices.slice(0, 8),
  };
}

/**
 * 13-Week Rolling Cash Flow Forecast (Mercury / Puzzle style).
 * Combines live cash balances, open AR invoices, recurring invoice templates,
 * open AP vendor bills, recurring expenses, and trailing non-recurring operating burn.
 */
export function computeCashForecast(
  deps: Deps,
  weeksCount = 13,
  currencyOverride?: string,
): CashForecastReport {
  const { db } = deps;
  const clampedWeeks = Math.min(Math.max(Math.round(weeksCount), 4), 26);
  const metrics = computeBooksMetrics(db, currencyOverride);
  const { currency, today } = metrics;

  const horizonEnd = addDaysIso(today, clampedWeeks * 7);
  const buckets = Array.from({ length: clampedWeeks }, (_, idx) => {
    const weekStart = addDaysIso(today, idx * 7);
    const weekEnd = addDaysIso(weekStart, 6);
    const d = new Date(`${weekStart}T00:00:00Z`);
    const label = d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
    return {
      weekIndex: idx,
      weekStart,
      weekEnd,
      label,
      scheduledInflows: 0,
      recurringInflows: 0,
      scheduledOutflows: 0,
      recurringOutflows: 0,
      estimatedOperatingSpend: 0,
      highlights: [] as string[],
    };
  });

  const bucketIndexFor = (isoDate: string): number => {
    const diffMs =
      Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
    const days = Math.floor(diffMs / 86_400_000);
    if (days < 0) return 0;
    const idx = Math.floor(days / 7);
    return idx >= 0 && idx < clampedWeeks ? idx : -1;
  };

  // 1. Open AR invoices -> scheduled inflows
  let overdueCollectible = 0;
  const openInvoices = db
    .select()
    .from(invoices)
    .all()
    .filter(
      (inv) =>
        (inv.visibilityState ?? 0) !== 1 &&
        isReceivableInvoice(inv) &&
        (inv.currencyCode || currency).toUpperCase() === currency,
    );
  for (const inv of openInvoices) {
    const owed = Math.max(0, num(inv.outstanding));
    if (owed <= 0) continue;
    const due = (inv.dueDate || inv.createDate || today).slice(0, 10);
    if (due < today) {
      overdueCollectible += owed;
      // Weight overdue collection expected over week 2 (realistic collection lag)
      const targetIdx = Math.min(1, clampedWeeks - 1);
      buckets[targetIdx].scheduledInflows += owed;
      if (buckets[targetIdx].highlights.length < 3) {
        buckets[targetIdx].highlights.push(
          `Overdue Inv #${inv.invoiceNumber || inv.sourceId} (+${round2(owed)})`,
        );
      }
    } else {
      const idx = bucketIndexFor(due);
      if (idx >= 0) {
        buckets[idx].scheduledInflows += owed;
        if (buckets[idx].highlights.length < 3) {
          buckets[idx].highlights.push(
            `Inv #${inv.invoiceNumber || inv.sourceId} (+${round2(owed)})`,
          );
        }
      }
    }
  }

  // 2. Active recurring invoice profiles -> recurring inflows
  const activeRecInvoices = db
    .select()
    .from(recurringProfiles)
    .all()
    .filter(
      (r) =>
        (r.visibilityState ?? 0) === 0 &&
        /active/i.test(r.status ?? "active") &&
        (r.currencyCode || currency).toUpperCase() === currency &&
        num(r.amount) > 0,
    );
  for (const rec of activeRecInvoices) {
    let cursor = (rec.nextDate || today).slice(0, 10);
    let safety = 0;
    while (cursor && cursor <= horizonEnd && safety < 40) {
      safety++;
      if (cursor >= today) {
        const idx = bucketIndexFor(cursor);
        if (idx >= 0) buckets[idx].recurringInflows += num(rec.amount);
      }
      const next = addFrequencyIso(cursor, rec.frequency);
      if (!next || next <= cursor) break;
      cursor = next;
    }
  }

  // 3. Open AP vendor bills -> scheduled outflows
  const openBills = db
    .select()
    .from(bills)
    .all()
    .filter(
      (b) =>
        (b.visibilityState ?? 0) === 0 &&
        !/^(paid|void|deleted)$/i.test(b.status ?? "") &&
        (b.currencyCode || currency).toUpperCase() === currency,
    );
  for (const b of openBills) {
    const owed =
      b.outstandingAmount !== null && b.outstandingAmount !== ""
        ? Math.max(0, num(b.outstandingAmount))
        : Math.max(0, num(b.amount) - num(b.paidAmount));
    if (owed <= 0) continue;
    const due = (b.dueDate || b.issueDate || today).slice(0, 10);
    const idx = bucketIndexFor(due);
    if (idx >= 0) {
      buckets[idx].scheduledOutflows += owed;
      if (buckets[idx].highlights.length < 3) {
        buckets[idx].highlights.push(`Bill ${b.billNumber || b.sourceId} (-${round2(owed)})`);
      }
    }
  }

  // 4. Active recurring expenses -> recurring outflows
  const activeRecExpenses = db
    .select()
    .from(recurringExpenses)
    .all()
    .filter(
      (r) =>
        r.status === "active" &&
        (r.currencyCode || currency).toUpperCase() === currency &&
        num(r.amount) > 0,
    );
  for (const rec of activeRecExpenses) {
    let cursor = (rec.nextDate || today).slice(0, 10);
    let safety = 0;
    while (cursor && cursor <= horizonEnd && safety < 40) {
      safety++;
      if (cursor >= today) {
        const idx = bucketIndexFor(cursor);
        if (idx >= 0) buckets[idx].recurringOutflows += num(rec.amount);
      }
      const next = addFrequencyIso(cursor, rec.frequency);
      if (!next || next <= cursor) break;
      cursor = next;
    }
  }

  // 5. Baseline variable operating spend (trailing 90-day expenses not created by recurring profiles)
  const start90 = addDaysIso(today, -90);
  const recentVariableSpend = db
    .select()
    .from(expenses)
    .all()
    .filter(
      (e) =>
        (e.visibilityState ?? 0) === 0 &&
        !e.profileSourceId &&
        (e.currencyCode || currency).toUpperCase() === currency &&
        (e.date ?? "").slice(0, 10) >= start90 &&
        (e.date ?? "").slice(0, 10) <= today,
    )
    .reduce((sum, e) => sum + Math.abs(num(e.amount)), 0);
  const avgWeeklyOperatingSpend = round2(recentVariableSpend / (90 / 7));

  let runningCash = metrics.cashOnHand;
  let lowestCashBalance = runningCash;
  let lowestCashWeekLabel = buckets[0]?.label ?? today;

  const weeks: CashForecastWeek[] = buckets.map((b) => {
    const scheduledInflows = round2(b.scheduledInflows);
    const recurringInflows = round2(b.recurringInflows);
    const scheduledOutflows = round2(b.scheduledOutflows);
    const recurringOutflows = round2(b.recurringOutflows);
    const estimatedOperatingSpend = avgWeeklyOperatingSpend;
    const totalInflows = round2(scheduledInflows + recurringInflows);
    const totalOutflows = round2(scheduledOutflows + recurringOutflows + estimatedOperatingSpend);
    const netCashFlow = round2(totalInflows - totalOutflows);
    runningCash = round2(runningCash + netCashFlow);
    if (runningCash < lowestCashBalance) {
      lowestCashBalance = runningCash;
      lowestCashWeekLabel = b.label;
    }
    return {
      weekIndex: b.weekIndex,
      weekStart: b.weekStart,
      weekEnd: b.weekEnd,
      label: b.label,
      scheduledInflows,
      recurringInflows,
      scheduledOutflows,
      recurringOutflows,
      estimatedOperatingSpend,
      totalInflows,
      totalOutflows,
      netCashFlow,
      endingCash: runningCash,
      highlights: b.highlights,
    };
  });

  const avgWeeklyNet =
    weeks.length > 0 ? round2(weeks.reduce((s, w) => s + w.netCashFlow, 0) / weeks.length) : 0;
  const runwayMonths =
    avgWeeklyNet < 0 && metrics.cashOnHand > 0
      ? round2(metrics.cashOnHand / (Math.abs(avgWeeklyNet) * 4.333))
      : metrics.runwayMonths;

  return {
    currency,
    generatedAt: new Date().toISOString(),
    startingCash: metrics.cashOnHand,
    endingCash13w: runningCash,
    lowestCashBalance,
    lowestCashWeekLabel,
    avgWeeklyNet,
    avgWeeklyOperatingSpend,
    overdueCollectible: round2(overdueCollectible),
    runwayMonths,
    weeks,
  };
}

/** Compact grounded snapshot of live books for Gemini 4 CFO & Close reasoning. */
export function buildLedgerSnapshot(deps: Deps, currencyOverride?: string) {
  const { db } = deps;
  const info = loadReportBusinessInfo(db);
  const close = computeCloseReadiness(deps, currencyOverride);
  const forecast = computeCashForecast(deps, 13, close.currency);
  const { currency, periodStart, periodEnd } = close.metrics;

  const revByClient = runReport(db, "revenue-by-client", {
    start: periodStart,
    end: periodEnd,
    currency,
  });
  const expReport = runReport(db, "expense-report", {
    start: periodStart,
    end: periodEnd,
    currency,
  });

  const topClients = revByClient.rows
    .filter((r) => r.kind === "line" || (!r.kind && !/^total/i.test(r.label)))
    .slice(0, 8)
    .map((r) => ({ client: r.label, value: r.cells[r.cells.length - 1] }));

  const topCategories = expReport.rows
    .filter((r) => r.kind === "line" || (!r.kind && !/^total/i.test(r.label)))
    .slice(0, 10)
    .map((r) => ({ category: r.label, value: r.cells[r.cells.length - 1] }));

  return {
    business: {
      name: info.companyName || "Business",
      currency,
      today: businessToday(info),
      fiscalYearStartMonth: info.fiscalYearStartMonth,
    },
    metrics: close.metrics,
    closeReadiness: {
      score: close.score,
      grade: close.grade,
      openIssues: close.checks
        .filter((c) => c.severity !== "pass")
        .map((c) => ({
          id: c.id,
          title: c.title,
          severity: c.severity,
          count: c.count,
          amount: c.amount,
          summary: c.summary,
          href: c.href,
        })),
      topOverdueInvoices: close.topOverdueInvoices.slice(0, 5),
    },
    cashForecastSummary: {
      startingCash: forecast.startingCash,
      endingCash13w: forecast.endingCash13w,
      lowestCashBalance: forecast.lowestCashBalance,
      lowestCashWeekLabel: forecast.lowestCashWeekLabel,
      avgWeeklyNet: forecast.avgWeeklyNet,
      overdueCollectible: forecast.overdueCollectible,
      runwayMonths: forecast.runwayMonths,
    },
    topClients,
    topCategories,
  };
}

/** Reads the most recent cached CFO Brief from app_events, or null. */
export function getLatestCfoBrief(sqlite: SqliteDatabase): CfoBrief | null {
  const row = sqlite
    .prepare(
      "SELECT payload_json FROM app_events WHERE type = 'ai.cfo_brief' ORDER BY id DESC LIMIT 1",
    )
    .get() as { payload_json?: string } | undefined;
  if (!row?.payload_json) return null;
  try {
    const parsed = JSON.parse(row.payload_json) as CfoBrief;
    if (
      parsed &&
      typeof parsed.headline === "string" &&
      typeof parsed.executiveSummary === "string"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/** Generates a grounded Executive CFO Brief via Vertex AI (default: gemini-4-neon). */
export async function generateCfoBrief(
  deps: Deps & {
    recordEvent?: (type: string, source: string, payload: Record<string, unknown>) => void;
  },
  opts: { tier?: VertexModelTier; focus?: string; currency?: string } = {},
): Promise<CfoBrief> {
  const tier: VertexModelTier = opts.tier ?? "pro";
  const snapshot = buildLedgerSnapshot(deps, opts.currency);
  const prompt = [
    "You are an institutional-grade AI CFO and CPA reviewing live accounting books for a business owner.",
    "Write a concise, razor-sharp Executive Financial Brief grounded STRICTLY in the provided ledger figures. Never invent numbers.",
    opts.focus ? `Special focus requested by the owner: ${opts.focus}` : "",
    "",
    "Return ONLY valid JSON with this exact shape:",
    JSON.stringify({
      headline: "One crisp editorial sentence summarizing current financial health",
      executiveSummary:
        "2-3 tight paragraphs covering profitability, cash position & 13-week trajectory, and receivables/close risks with exact figures",
      highlights: [
        {
          kind: "positive | risk | opportunity",
          title: "Short label",
          detail: "Concrete grounded insight",
          metric: "Optional short figure e.g. $14,200 or 38%",
        },
      ],
      recommendedActions: [
        {
          priority: "high | medium | low",
          title: "Specific action",
          rationale: "Why it matters now",
          href: "/invoices or /expenses or /banking/reconcile or /bills or /accounting or /reports",
        },
      ],
    }),
    "",
    `Live Ledger Snapshot:\n${JSON.stringify(snapshot)}`,
  ]
    .filter(Boolean)
    .join("\n");

  const { data, model } = await generateVertexJson({
    prompt,
    tier,
    maxOutputTokens: 2500,
  });

  const raw = isRecord(data) ? data : {};
  const brief: CfoBrief = {
    headline:
      typeof raw.headline === "string" && raw.headline.trim()
        ? raw.headline.trim()
        : `Books are ${snapshot.closeReadiness.grade.toLowerCase()} (${snapshot.closeReadiness.score}/100) with ${formatMoneyStr(snapshot.metrics.ytdNetProfit, snapshot.metrics.currency)} YTD net profit.`,
    executiveSummary:
      typeof raw.executiveSummary === "string" && raw.executiveSummary.trim()
        ? raw.executiveSummary.trim()
        : "Review the live ledger metrics and close readiness checks below.",
    highlights: Array.isArray(raw.highlights)
      ? raw.highlights
          .filter(isRecord)
          .slice(0, 6)
          .map((h) => ({
            kind:
              h.kind === "positive" || h.kind === "risk" || h.kind === "opportunity"
                ? h.kind
                : "positive",
            title: String(h.title ?? "Observation"),
            detail: String(h.detail ?? ""),
            ...(typeof h.metric === "string" && h.metric.trim() ? { metric: h.metric.trim() } : {}),
          }))
      : [],
    recommendedActions: Array.isArray(raw.recommendedActions)
      ? raw.recommendedActions
          .filter(isRecord)
          .slice(0, 6)
          .map((a) => ({
            priority:
              a.priority === "high" || a.priority === "medium" || a.priority === "low"
                ? a.priority
                : "medium",
            title: String(a.title ?? "Review books"),
            rationale: String(a.rationale ?? ""),
            href: typeof a.href === "string" && a.href.startsWith("/") ? a.href : "/accounting",
          }))
      : [],
    model,
    tier,
    generatedAt: new Date().toISOString(),
    currency: snapshot.metrics.currency,
  };

  deps.recordEvent?.(
    "ai.cfo_brief",
    "ai-intelligence",
    brief as unknown as Record<string, unknown>,
  );
  return brief;
}

/** AI Month-End Close Audit: prioritizes close exceptions & proposes balanced adjusting journal entries. */
export async function generateCloseAudit(
  deps: Deps,
  opts: { tier?: VertexModelTier; currency?: string } = {},
): Promise<CloseAuditResult> {
  const tier: VertexModelTier = opts.tier ?? "pro";
  const close = computeCloseReadiness(deps, opts.currency);
  const accountsList = deps.db
    .select({
      sourceId: journalEntryAccounts.sourceId,
      name: journalEntryAccounts.name,
      accountNumber: journalEntryAccounts.accountNumber,
      accountType: journalEntryAccounts.accountType,
    })
    .from(journalEntryAccounts)
    .all()
    .slice(0, 60);

  const prompt = [
    "You are an AI Controller conducting a month-end close audit (like Campfire / Puzzle / Digits).",
    "Inspect the live close readiness report and chart of accounts. Prioritize the exact close steps required and, if any adjusting entries are warranted (accruals, deferred revenue, prepaid amortization, or clearing uncategorized spend), propose strictly BALANCED journal entries (sum of debits === sum of credits).",
    "Never fabricate balances. If no adjusting journal entry is needed, return an empty array for suggestedJournalEntries.",
    "",
    "Return ONLY valid JSON with shape:",
    JSON.stringify({
      summary: "Concise 2-sentence close status summary",
      closeStatus: "ready | needs_review | blocked",
      steps: [
        {
          priority: 1,
          title: "Step title",
          detail: "Exact instruction grounded in the exceptions",
          href: "/expenses",
          estimatedImpact: "$1,250",
        },
      ],
      suggestedJournalEntries: [
        {
          name: "Accrued Revenue / Prepaid Adjustment",
          date: close.metrics.today,
          description: "Short entry description",
          rationale: "Why this adjustment is suggested",
          lines: [
            {
              accountName: "Exact account name from COA",
              debit: 100,
              credit: 0,
              memo: "Line memo",
            },
            {
              accountName: "Exact account name from COA",
              debit: 0,
              credit: 100,
              memo: "Line memo",
            },
          ],
        },
      ],
    }),
    "",
    `Close Readiness Report:\n${JSON.stringify(close)}`,
    `Chart of Accounts:\n${JSON.stringify(accountsList)}`,
  ].join("\n");

  const { data, model } = await generateVertexJson({
    prompt,
    tier,
    maxOutputTokens: 2500,
  });

  const raw = isRecord(data) ? data : {};
  const suggestedJournalEntries = Array.isArray(raw.suggestedJournalEntries)
    ? raw.suggestedJournalEntries
        .filter(isRecord)
        .map((je) => {
          const lines = Array.isArray(je.lines)
            ? je.lines.filter(isRecord).map((l) => ({
                accountName: String(l.accountName ?? "General Account"),
                debit: round2(Math.max(0, num(l.debit))),
                credit: round2(Math.max(0, num(l.credit))),
                memo: String(l.memo ?? ""),
              }))
            : [];
          const debits = round2(lines.reduce((s, l) => s + l.debit, 0));
          const credits = round2(lines.reduce((s, l) => s + l.credit, 0));
          return {
            name: String(je.name ?? "Adjusting Entry"),
            date:
              typeof je.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(je.date)
                ? je.date
                : close.metrics.today,
            description: String(je.description ?? ""),
            rationale: String(je.rationale ?? ""),
            lines,
            balanced: lines.length >= 2 && debits > 0 && Math.abs(debits - credits) < 0.01,
          };
        })
        .filter((je) => je.balanced)
        .map(({ balanced: _balanced, ...rest }) => rest)
    : [];

  return {
    summary:
      typeof raw.summary === "string" && raw.summary.trim()
        ? raw.summary.trim()
        : `Books scored ${close.score}/100 (${close.grade}).`,
    closeStatus:
      raw.closeStatus === "ready" ||
      raw.closeStatus === "needs_review" ||
      raw.closeStatus === "blocked"
        ? raw.closeStatus
        : close.score >= 85
          ? "ready"
          : close.score >= 60
            ? "needs_review"
            : "blocked",
    steps: Array.isArray(raw.steps)
      ? raw.steps
          .filter(isRecord)
          .slice(0, 8)
          .map((s, idx) => ({
            priority: Number(s.priority) || idx + 1,
            title: String(s.title ?? "Close step"),
            detail: String(s.detail ?? ""),
            href: typeof s.href === "string" && s.href.startsWith("/") ? s.href : "/accounting",
            ...(typeof s.estimatedImpact === "string" && s.estimatedImpact.trim()
              ? { estimatedImpact: s.estimatedImpact.trim() }
              : {}),
          }))
      : [],
    suggestedJournalEntries,
    model,
    generatedAt: new Date().toISOString(),
  };
}

/** Explains any Freshbos financial report with variance, margin drivers, and anomalies. */
export async function explainFinancialReport(
  report: Report,
  opts: { tier?: VertexModelTier; question?: string } = {},
): Promise<ReportExplanation> {
  const tier: VertexModelTier = opts.tier ?? "pro";
  const compactReport = {
    type: report.type,
    title: report.title,
    subtitle: report.subtitle,
    dateRangeLabel: report.dateRangeLabel,
    accountingMethod: report.accountingMethod,
    currency: report.currency,
    period: report.period,
    comparePeriod: report.comparePeriod,
    columns: report.columns.map((c) => c.label),
    rows: report.rows.slice(0, 120).map((r) => ({
      label: r.label,
      kind: r.kind,
      cells: r.cells,
    })),
  };

  const prompt = [
    "You are an expert CPA and financial analyst explaining a live accounting report to the business owner.",
    "Cite exact numbers from the report. Never invent lines or figures not present in the data.",
    opts.question ? `The user specifically asked: ${opts.question}` : "",
    "",
    "Return ONLY valid JSON with shape:",
    JSON.stringify({
      headline: "One sharp takeaway sentence",
      summary: "Concise 1-2 paragraph explanation of performance, composition, and period changes",
      keyDrivers: [
        {
          label: "Line or category name",
          insight: "What moved and why it matters",
          direction: "up | down | flat",
        },
      ],
      watchItems: ["Specific anomaly, concentration risk, or item to double-check"],
      taxAndCashNotes: "Practical cash flow or tax planning takeaway based on this report",
    }),
    "",
    `Report Data:\n${JSON.stringify(compactReport)}`,
  ]
    .filter(Boolean)
    .join("\n");

  const { data, model } = await generateVertexJson({
    prompt,
    tier,
    maxOutputTokens: 2048,
  });

  const raw = isRecord(data) ? data : {};
  return {
    headline:
      typeof raw.headline === "string" && raw.headline.trim()
        ? raw.headline.trim()
        : `${report.title} analysis (${report.currency})`,
    summary:
      typeof raw.summary === "string" && raw.summary.trim()
        ? raw.summary.trim()
        : "Report analyzed. Review the key drivers below.",
    keyDrivers: Array.isArray(raw.keyDrivers)
      ? raw.keyDrivers
          .filter(isRecord)
          .slice(0, 6)
          .map((d) => ({
            label: String(d.label ?? ""),
            insight: String(d.insight ?? ""),
            direction:
              d.direction === "up" || d.direction === "down" || d.direction === "flat"
                ? d.direction
                : "flat",
          }))
      : [],
    watchItems: Array.isArray(raw.watchItems)
      ? raw.watchItems.map(String).filter(Boolean).slice(0, 6)
      : [],
    taxAndCashNotes: typeof raw.taxAndCashNotes === "string" ? raw.taxAndCashNotes.trim() : "",
    model,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Natural-Language Ledger Capture (Quick Capture).
 * Turns free-form text ("Paid Figma $45 today", "Invoice Acme 10h consulting at $180/hr net 30")
 * into a structured proposal matched against the business's real clients, categories, vendors, and items.
 */
export async function parseNaturalLanguageCapture(
  deps: Deps,
  text: string,
  opts: { tier?: VertexModelTier } = {},
): Promise<CapturedProposal> {
  const { db } = deps;
  const info = loadReportBusinessInfo(db);
  const currency = info.baseCurrency || "USD";
  const today = businessToday(info);

  const clientList = db
    .select({
      sourceId: clients.sourceId,
      organization: clients.organization,
      firstName: clients.firstName,
      lastName: clients.lastName,
      email: clients.email,
    })
    .from(clients)
    .all()
    .slice(0, 60)
    .map((c) => ({
      id: c.sourceId,
      name: c.organization || `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim(),
      email: c.email,
    }));

  const categoryList = db
    .select({ sourceId: expenseCategories.sourceId, category: expenseCategories.category })
    .from(expenseCategories)
    .all()
    .filter((c) => c.category)
    .slice(0, 60)
    .map((c) => ({ id: c.sourceId, name: c.category }));

  const vendorList = db
    .select({ sourceId: billVendors.sourceId, name: billVendors.name })
    .from(billVendors)
    .all()
    .slice(0, 40);

  const projectList = db
    .select({
      sourceId: projects.sourceId,
      title: projects.title,
      clientSourceId: projects.clientSourceId,
    })
    .from(projects)
    .all()
    .slice(0, 40);

  const itemList = db
    .select({ sourceId: items.sourceId, name: items.name, unitCostAmount: items.unitCostAmount })
    .from(items)
    .all()
    .slice(0, 40);

  const taxList = db
    .select({ sourceId: taxes.sourceId, name: taxes.name, amount: taxes.amount })
    .from(taxes)
    .all()
    .slice(0, 20);

  const accountList = db
    .select({
      sourceId: journalEntryAccounts.sourceId,
      name: journalEntryAccounts.name,
      accountType: journalEntryAccounts.accountType,
    })
    .from(journalEntryAccounts)
    .all()
    .slice(0, 50);

  const prompt = [
    "You convert natural-language bookkeeping notes into structured accounting entries.",
    `Today's date: ${today}. Default currency: ${currency}.`,
    "Match existing clients, categories, vendors, projects, items, or accounts by their exact `id` when there is a clear match.",
    "Pick ONE `kind`: expense | invoice | estimate | bill | time_entry | journal_entry | client.",
    "",
    "Payload schemas by kind:",
    '- expense: { vendor, amount (string "45.00"), currencyCode, date (YYYY-MM-DD), categorySourceId (id or null), categoryName, notes }',
    '- invoice: { clientSourceId (id or null), clientName, createDate, dueDate, currencyCode, notes, lines: [{ name, description, quantity (number), unitCost (string "150.00") }] }',
    "- estimate: { clientSourceId (id or null), clientName, createDate, currencyCode, notes, lines: [{ name, description, quantity (number), unitCost (string) }] }",
    "- bill: { vendorSourceId (id or null), vendorName, billNumber, issueDate, dueDate, currencyCode, amount (string), notes }",
    "- time_entry: { clientSourceId (id or null), projectSourceId (id or null), date (YYYY-MM-DD), durationHours (number), billable (boolean), note }",
    "- journal_entry: { name, date (YYYY-MM-DD), description, currencyCode, lines: [{ accountSourceId (id or null), accountName, debit (number), credit (number), description }] } (MUST balance: total debit === total credit)",
    "- client: { organization, firstName, lastName, email, phone, currencyCode, note }",
    "",
    "Return ONLY valid JSON with shape:",
    '{"kind": "...", "confidence": 0.0-1.0, "summary": "Plain-English one-sentence confirmation", "warnings": ["..."], "payload": { ... }}',
    "",
    `Business Catalog:\n${JSON.stringify({
      clients: clientList,
      expenseCategories: categoryList,
      vendors: vendorList,
      projects: projectList,
      items: itemList,
      taxes: taxList,
      accounts: accountList,
    })}`,
    "",
    `User input:\n${text}`,
  ].join("\n");

  const { data, model } = await generateVertexJson({
    prompt,
    tier: opts.tier ?? "fast",
    maxOutputTokens: 1600,
  });

  const raw = isRecord(data) ? data : {};
  const validKinds = new Set([
    "expense",
    "invoice",
    "estimate",
    "bill",
    "time_entry",
    "journal_entry",
    "client",
  ]);
  const kind = (
    typeof raw.kind === "string" && validKinds.has(raw.kind) ? raw.kind : "expense"
  ) as CapturedProposal["kind"];
  const conf = Number(raw.confidence);

  return {
    kind,
    confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : 0.75,
    summary:
      typeof raw.summary === "string" && raw.summary.trim()
        ? raw.summary.trim()
        : `Proposed ${kind.replace("_", " ")} entry`,
    warnings: Array.isArray(raw.warnings) ? raw.warnings.map(String).filter(Boolean) : [],
    payload: isRecord(raw.payload) ? raw.payload : {},
    model,
  };
}

/** Drafts a tailored overdue-invoice collection follow-up email (never sends automatically). */
export async function draftOverdueCollectionEmail(
  deps: Deps,
  invoiceSourceId: string,
  tone: "friendly" | "firm" | "final" = "friendly",
): Promise<CollectionEmailDraft> {
  const { db } = deps;
  const info = loadReportBusinessInfo(db);
  const inv = db
    .select()
    .from(invoices)
    .all()
    .find((i) => i.sourceId === invoiceSourceId);
  if (!inv) {
    throw Object.assign(new Error(`Invoice '${invoiceSourceId}' not found`), { status: 404 });
  }
  const client = inv.clientSourceId
    ? db
        .select()
        .from(clients)
        .all()
        .find((c) => c.sourceId === inv.clientSourceId)
    : null;

  const clientName =
    inv.organization ||
    client?.organization ||
    `${inv.firstName || client?.firstName || ""} ${inv.lastName || client?.lastName || ""}`.trim() ||
    "Client";
  const overdue = daysOverdue(inv, businessToday(info));
  const currency = (inv.currencyCode || info.baseCurrency || "USD").toUpperCase();
  const outstanding = formatMoneyStr(Math.max(0, num(inv.outstanding || inv.amount)), currency);

  const prompt = [
    "Draft a concise, high-trust invoice payment reminder email from a business to its client.",
    `Tone: ${tone} (friendly = warm & helpful; firm = clear & professional urgency; final = formal final notice before late fee/escalation).`,
    'Return ONLY valid JSON: {"subject": "...", "body": "..."}',
    "",
    JSON.stringify({
      businessName: info.companyName || "Our Team",
      clientName,
      contactFirstName: inv.firstName || client?.firstName || "",
      invoiceNumber: inv.invoiceNumber || inv.sourceId,
      createDate: inv.createDate,
      dueDate: inv.dueDate,
      daysOverdue: overdue,
      amountDue: outstanding,
    }),
  ].join("\n");

  const { data, model } = await generateVertexJson({
    prompt,
    tier: "fast",
    maxOutputTokens: 900,
  });

  const raw = isRecord(data) ? data : {};
  return {
    invoiceSourceId: inv.sourceId,
    invoiceNumber: inv.invoiceNumber || inv.sourceId,
    clientName,
    toEmail: client?.email || null,
    subject:
      typeof raw.subject === "string" && raw.subject.trim()
        ? raw.subject.trim()
        : `Payment reminder: Invoice #${inv.invoiceNumber || inv.sourceId} (${outstanding})`,
    body:
      typeof raw.body === "string" && raw.body.trim()
        ? raw.body.trim()
        : `Hi ${clientName},\n\nThis is a quick reminder regarding Invoice #${inv.invoiceNumber || inv.sourceId} for ${outstanding}, which was due on ${inv.dueDate || "receipt"}. Please let us know if you need another copy or have any questions.\n\nBest regards,\n${info.companyName || ""}`,
    tone,
    model,
  };
}
