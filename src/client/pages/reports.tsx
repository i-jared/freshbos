import React, { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronLeft,
  FileSpreadsheet,
  FileText,
  Maximize2,
  Minimize2,
  Printer,
  Settings,
  Star,
  X,
} from "lucide-react";
import type { ReportExplanation } from "../../server/ai/intelligence";
import { AskComposer } from "../components/AskComposer";
import { useAgentSession } from "../lib/agent";
import { apiGet, apiSend, errorMessage } from "../lib/api";
import { EmptyState, Loading } from "../components/ui";
import { exportCsv } from "../lib/csv";
import { isAsOfReport, usesAccountingMethod } from "./reporting/report-modes";
import { reportRangeError } from "../lib/report-search";
import type { ReportCompare, ReportSearch } from "../lib/report-search";
import { useToast } from "../components/toast";
import { defaultLocale, money } from "../lib/format";
import { useBusinessProfile, useToday } from "../lib/business";
import { usePageTitle } from "../lib/page-title";
import { NotFoundScreen } from "../components/route-status";
import { fiscalYearLabel, fiscalYearOf, fiscalYearRange } from "../../shared/fiscal-year";

type ReportColumn = {
  key: string;
  label: string;
  num?: boolean;
  align?: "left" | "right" | "center";
};

type ReportRow = {
  label: string;
  cells: Array<string | number>;
  kind?: "section" | "subtotal" | "total" | "line";
  indent?: boolean;
  indentLevel?: 0 | 1 | 2;
  clickable?: boolean;
  badgeCells?: boolean;
  icon?: "cogs" | "none";
  currencySuffix?: boolean;
  href?: string;
};

type Report = {
  type: string;
  title: string;
  companyName?: string;
  subtitle?: string;
  dateRangeLabel?: string;
  accountingMethod?: "accrual" | "cash";
  currency: string;
  availableCurrencies?: string[];
  period: { start: string; end: string };
  columns: ReportColumn[];
  rows: ReportRow[];
  footnotes?: string[];
  summaryCards?: Array<{ label: string; value: string | number; isMoney?: boolean }>;
  generatedAt: string;
};

type ReportIconKind =
  | "invoice-details"
  | "expense-report"
  | "mileage"
  | "item-sales"
  | "revenue-by-client"
  | "recurring-revenue"
  | "recurring-revenue-details"
  | "accounts-aging"
  | "payments-collected"
  | "accounts-payable-aging"
  | "credit-balance"
  | "online-payments"
  | "balance-sheet"
  | "profit-loss"
  | "general-ledger"
  | "trial-balance"
  | "bank-reconciliation"
  | "tax-summary"
  | "tax-payments"
  | "cash-flow"
  | "journal-entry"
  | "time-entry-details"
  | "retainer-summary"
  | "project-profitability"
  | "profitability-details"
  | "team-utilization"
  | "audit-log";

type ReportDef = {
  id: string;
  title: string;
  desc: string;
  icon: ReportIconKind;
};

const CATEGORIES: Array<{ group: string; reports: ReportDef[] }> = [
  {
    group: "Invoice and Expense Reports",
    reports: [
      {
        id: "invoice-details",
        title: "Invoice Details",
        desc: "A detailed summary of all invoices you've sent over a period of time",
        icon: "invoice-details",
      },
      {
        id: "expense-report",
        title: "Expense Report",
        desc: "See how much money you're spending, and where you're spending it",
        icon: "expense-report",
      },
      {
        id: "mileage",
        title: "Mileage Report",
        desc: "Business trips with their distance and what they're worth at your mileage rate",
        icon: "mileage",
      },
      {
        id: "item-sales",
        title: "Item Sales",
        desc: "See how much money you're making from each item you sell",
        icon: "item-sales",
      },
      {
        id: "revenue-by-client",
        title: "Revenue by Client",
        desc: "A breakdown of how much revenue each of your clients is bringing in.",
        icon: "revenue-by-client",
      },
      {
        id: "recurring-revenue",
        title: "Recurring Revenue Annual",
        desc: "An annual summary of your recurring revenue",
        icon: "recurring-revenue",
      },
      {
        id: "recurring-revenue-details",
        title: "Recurring Revenue Details",
        desc: "A detailed breakdown of your projected recurring revenue",
        icon: "recurring-revenue-details",
      },
    ],
  },
  {
    group: "Payments Reports",
    reports: [
      {
        id: "accounts-aging",
        title: "Accounts Aging",
        desc: "Find out which clients are taking a long time to pay",
        icon: "accounts-aging",
      },
      {
        id: "payments-collected",
        title: "Payments Collected",
        desc: "A summary of all the payments you have collected over a period of time",
        icon: "payments-collected",
      },
      {
        id: "accounts-payable-aging",
        title: "Accounts Payable Aging",
        desc: "Find out how much each vendor needs to be paid",
        icon: "accounts-payable-aging",
      },
      {
        id: "credit-balance",
        title: "Credit Balance",
        desc: "Summary of all your credit balance for your clients over a period of time",
        icon: "credit-balance",
      },
      {
        id: "online-payments",
        title: "Online Payments",
        desc: "A summary of online payment orders, gateway fees, and net payouts",
        icon: "online-payments",
      },
    ],
  },
  {
    group: "Accounting Reports",
    reports: [
      {
        id: "balance-sheet",
        title: "Balance Sheet",
        desc: "A snapshot of your company's assets, liabilities, and equity at any given point in time",
        icon: "balance-sheet",
      },
      {
        id: "profit-loss",
        title: "Profit and Loss",
        desc: "A summary of your total income, expenses, and net profit",
        icon: "profit-loss",
      },
      {
        id: "general-ledger",
        title: "General Ledger",
        desc: "A complete record of your transactions to help you prepare financial statements",
        icon: "general-ledger",
      },
      {
        id: "trial-balance",
        title: "Trial Balance",
        desc: "A quick gut check to make sure your books are balanced",
        icon: "trial-balance",
      },
      {
        id: "bank-reconciliation",
        title: "Bank Reconciliation Summary",
        desc: "Review bank transactions that have yet to be matched with expenses in Bank Reconciliation",
        icon: "bank-reconciliation",
      },
      {
        id: "tax-summary",
        title: "Sales Tax Summary",
        desc: "Helps determine how much you owe the government in Sales Taxes",
        icon: "tax-summary",
      },
      {
        id: "tax-payments",
        title: "Tax Payments",
        desc: "The sales tax you paid to, or got back from, the tax agency, against what you owe",
        icon: "tax-payments",
      },
      {
        id: "cash-flow",
        title: "Cash Flow",
        desc: "Overview of Cash coming in and going out of your business",
        icon: "cash-flow",
      },
      {
        id: "journal-entry",
        title: "Journal Entry",
        desc: "Helps you see all the Manual Journal Entries and Adjustments made to your books",
        icon: "journal-entry",
      },
    ],
  },
  {
    group: "Time Tracking and Project Reports",
    reports: [
      {
        id: "time-entry-details",
        title: "Time Entry Details",
        desc: "A detailed summary of how much time you and / or your team tracked over a period of time",
        icon: "time-entry-details",
      },
      {
        id: "retainer-summary",
        title: "Retainer Summary",
        desc: "A detailed work summary for your retainer clients",
        icon: "retainer-summary",
      },
      {
        id: "project-profitability",
        title: "Profitability Summary",
        desc: "View a summary of a client's profitability across all their projects",
        icon: "project-profitability",
      },
      {
        id: "profitability-details",
        title: "Profitability Details",
        desc: "Get a detailed breakdown of project profitability by service and expense categories",
        icon: "profitability-details",
      },
      {
        id: "team-utilization",
        title: "Team Utilization",
        desc: "Overview of billable hours from team members against their expected capacity",
        icon: "team-utilization",
      },
    ],
  },
  {
    group: "Logs",
    reports: [
      {
        id: "audit-log",
        title: "Audit Log",
        desc: "View changes made to your books",
        icon: "audit-log",
      },
    ],
  },
];

const ALL_REPORTS: ReportDef[] = CATEGORIES.flatMap((c) => c.reports);
const FAVORITES_STORAGE_KEY = "freshbos:favorite-reports";
const LEGACY_FAVORITES_STORAGE_KEY = "fb_favorite_reports_v1";

function loadFavorites(): string[] {
  try {
    let raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) {
      // One-time migration from the old storage key.
      raw = localStorage.getItem(LEGACY_FAVORITES_STORAGE_KEY);
      if (raw) {
        localStorage.setItem(FAVORITES_STORAGE_KEY, raw);
        localStorage.removeItem(LEGACY_FAVORITES_STORAGE_KEY);
      }
    }
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((x) => typeof x === "string")) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

export function ReportsPage() {
  const [favorites, setFavorites] = useState<string[]>(() => loadFavorites());

  useEffect(() => {
    try {
      localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favorites));
    } catch {
      // ignore
    }
  }, [favorites]);

  const toggleFavorite = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const favReports = favorites
    .map((id) => ALL_REPORTS.find((r) => r.id === id))
    .filter((r): r is ReportDef => Boolean(r));

  const reportRow = (r: ReportDef) => {
    const isFav = favorites.includes(r.id);
    return (
      <li key={r.id}>
        <Link to="/reports/$reportId" params={{ reportId: r.id }} className="report-row">
          <span className="report-row-title">{r.title}</span>
          <span className="report-row-desc">{r.desc}</span>
        </Link>
        <button
          type="button"
          className={`report-star${isFav ? " is-on" : ""}`}
          onClick={(e) => toggleFavorite(r.id, e)}
          aria-pressed={isFav}
          aria-label={isFav ? `Remove ${r.title} from favorites` : `Add ${r.title} to favorites`}
          title={isFav ? "Remove from favorites" : "Add to favorites"}
        >
          <Star size={14} fill={isFav ? "currentColor" : "none"} />
        </button>
      </li>
    );
  };

  return (
    <div className="reports-hub">
      <div className="page-head">
        <div>
          <h1>Reports</h1>
        </div>
      </div>

      <AskComposer
        placeholder="Ask for a number, or describe the report you need"
        suggestions={[
          "Summarize profit and loss for this year",
          "Who owes us money, and how late is it?",
          "Where did spending change most this quarter?",
        ]}
      />

      {favReports.length > 0 ? (
        <section className="report-group">
          <h2>Favorites</h2>
          <ul className="report-list">{favReports.map(reportRow)}</ul>
        </section>
      ) : null}

      {CATEGORIES.map((cat) => (
        <section key={cat.group} className="report-group">
          <h2>{cat.group}</h2>
          <ul className="report-list">{cat.reports.map(reportRow)}</ul>
        </section>
      ))}
    </div>
  );
}

type DatePreset = { value: string; label: string; start: string; end: string };

/** Date presets relative to today (in the business timezone). Years are fiscal years. */
function buildDatePresets(today: string, fiscalStartMonth = 1, fiscalStartDay = 1): DatePreset[] {
  const y = fiscalYearOf(
    today || `${new Date().getFullYear()}-01-01`,
    fiscalStartMonth,
    fiscalStartDay,
  );
  const yearRange = (yr: number) => fiscalYearRange(yr, fiscalStartMonth, fiscalStartDay);
  const name = (yr: number) => fiscalYearLabel(yr, fiscalStartMonth, fiscalStartDay);
  return [
    { value: "thisYear", label: `This Year (${name(y)})`, ...yearRange(y) },
    { value: "lastYear", label: `Last Year (${name(y - 1)})`, ...yearRange(y - 1) },
    ...[2, 3, 4].map((k) => ({ value: String(y - k), label: name(y - k), ...yearRange(y - k) })),
    { value: "allTime", label: "All Time", start: "1900-01-01", end: "9999-12-31" },
    { value: "custom", label: "Custom", ...yearRange(y) },
  ];
}

/** Human label for an ISO 4217 code, in the business locale. */
function currencyLabel(code: string): string {
  try {
    const name = new Intl.DisplayNames([defaultLocale()], { type: "currency" }).of(code);
    return name && name !== code ? `${code} — ${name}` : code;
  } catch {
    return code;
  }
}

/**
 * Formats a number with 2 decimal places (without currency symbol) for regular report line rows.
 */
function formatNumber2(value: number | string): string {
  const num = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(num)) return String(value);
  return new Intl.NumberFormat(defaultLocale(), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

/**
 * Formats a currency value with 2 decimal places (e.g. `$12,345.67`, `$0.00`).
 */
function formatMoney2(value: number | string, currency: string): string {
  const num = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(num)) return String(value);
  let formatted: string;
  try {
    formatted = new Intl.NumberFormat(defaultLocale(), {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    formatted = `${num.toFixed(2)} ${currency}`;
    return formatted;
  }
  return formatted;
}

/**
 * Print only the report sheet (no app chrome). The table never scrolls on paper: wide reports
 * (12 months + total) print landscape with smaller type so every column fits on the page.
 */
function reportPrintCss(wide: boolean): string {
  return `
  @page { size: ${wide ? "landscape" : "portrait"}; margin: ${wide ? "8mm" : "12mm"}; }
  body * { visibility: hidden !important; }
  .report-print-area, .report-print-area * { visibility: visible !important; }
  .report-print-area {
    position: absolute !important; left: 0; top: 0; width: 100% !important; max-width: none !important;
    border: 0 !important; box-shadow: none !important; padding: 0 !important; min-height: 0 !important;
  }
  .report-print-area .no-print { display: none !important; }
  .report-print-area .report-table-scroll { overflow: visible !important; }
  .report-print-area table { width: 100% !important; min-width: 0 !important; table-layout: auto; }
  .report-print-area th, .report-print-area td { position: static !important; }
  .report-print-area tr { break-inside: avoid; }
  ${
    wide
      ? `.report-print-area th, .report-print-area td { font-size: 8pt !important; padding: 3px 3px !important; }
  .report-print-area td:first-child { white-space: normal !important; }`
      : ""
  }
`;
}

/** Report types the server also accepts under another name (old links). */
const REPORT_ALIASES = new Set([
  "account-balances",
  "bank-reconciliation-summary",
  "manual-journal-entry",
  "profitability-summary",
  "time-entry",
]);

/** /reports/<id>: the report, or "Page not found" for an unknown report. */
export function ReportDetailPage() {
  const { reportId } = useParams({ from: "/reports/$reportId" });
  const base = reportId.replace(/(:|--)(cash|accrual)$/, "");
  const known = ALL_REPORTS.some((r) => r.id === base) || REPORT_ALIASES.has(base);
  if (!known) return <NotFoundScreen />;
  return <ReportDetailView />;
}

function ReportDetailView() {
  const { reportId } = useParams({ from: "/reports/$reportId" });
  const navigate = useNavigate();
  const toast = useToast();
  const def = useMemo(
    () =>
      ALL_REPORTS.find((r) => r.id === reportId) ?? {
        id: reportId,
        title: reportId.replaceAll("-", " ").replaceAll(/\b\w/g, (c) => c.toUpperCase()),
        desc: "",
        icon: "profit-loss" as ReportIconKind,
      },
    [reportId],
  );

  usePageTitle(def.title);
  const profile = useBusinessProfile();
  const today = useToday();
  const DATE_PRESETS = useMemo(
    () => buildDatePresets(today, profile.fiscalYearStartMonth, profile.fiscalYearStartDay),
    [today, profile.fiscalYearStartMonth, profile.fiscalYearStartDay],
  );
  const thisYear = DATE_PRESETS[0];
  // Balance Sheet, Trial Balance and aging reports are point-in-time: one "as of" date.
  const asOfMode = isAsOfReport(reportId);
  const hasMethod = usesAccountingMethod(reportId);
  const defaultEnd = asOfMode ? today : thisYear.end;

  // The applied settings live in the URL, so reload, Back and shared links keep them.
  // An empty currency means "the business base currency".
  const search = useSearch({ from: "/reports/$reportId" }) as ReportSearch;
  const presetFromUrl = search.preset
    ? DATE_PRESETS.find((p) => p.value === search.preset)
    : undefined;
  const appliedPreset = presetFromUrl
    ? presetFromUrl.value
    : search.start || search.end
      ? "custom"
      : "thisYear";
  const appliedStart = presetFromUrl?.start ?? search.start ?? thisYear.start;
  const appliedEnd = asOfMode
    ? (search.asOf ?? search.end ?? today)
    : (presetFromUrl?.end ?? search.end ?? thisYear.end);
  const appliedMethod: "accrual" | "cash" = search.method ?? "accrual";
  const appliedCurrency = search.currency ?? "";
  // Profit and Loss only: compare with the previous period or year (FreshBooks "Compare Totals").
  const appliedCompare: ReportCompare | "" =
    reportId === "profit-loss" ? (search.compare ?? "") : "";
  // General Ledger only: one account, when opened from the Chart of Accounts.
  const appliedAccount = reportId === "general-ledger" ? (search.account ?? "") : "";
  // Audit Log only: one record's changes, when opened from an invoice's View Audit Log.
  const appliedRecord = reportId === "audit-log" ? (search.record ?? "") : "";

  const applySearch = (next: ReportSearch) =>
    navigate({ to: "/reports/$reportId", params: { reportId }, search: next });

  // Draft settings inside the right-hand slide-out Settings Drawer
  const [drawerOpen, setDrawerOpenState] = useState(false);
  const [draftPreset, setDraftPreset] = useState(appliedPreset);
  const [draftStart, setDraftStart] = useState(appliedStart);
  const [draftEnd, setDraftEnd] = useState(appliedEnd);
  const [draftMethod, setDraftMethod] = useState<"accrual" | "cash">(appliedMethod);
  const [draftCurrency, setDraftCurrency] = useState(appliedCurrency);
  const [draftCompare, setDraftCompare] = useState<ReportCompare | "">(appliedCompare);
  const draftError = asOfMode
    ? reportRangeError(draftEnd, draftEnd)
    : reportRangeError(draftStart, draftEnd);

  /** Opening the drawer starts from what is applied now. */
  const setDrawerOpen = (open: boolean | ((o: boolean) => boolean)) => {
    const next = typeof open === "function" ? open(drawerOpen) : open;
    if (next && !drawerOpen) {
      setDraftPreset(appliedPreset);
      setDraftStart(appliedStart);
      setDraftEnd(appliedEnd);
      setDraftMethod(appliedMethod);
      setDraftCurrency(appliedCurrency);
      setDraftCompare(appliedCompare);
    }
    setDrawerOpenState(next);
  };

  // Paper expansion & menus
  const [expanded, setExpanded] = useState(false);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const agent = useAgentSession();
  const [explaining, setExplaining] = useState(false);
  const [explanation, setExplanation] = useState<ReportExplanation | null>(null);

  useEffect(() => {
    setExplanation(null);
  }, [reportId, appliedStart, appliedEnd, appliedCurrency, appliedMethod, appliedCompare]);

  const handleExplainReport = async () => {
    setExplaining(true);
    try {
      const res = await apiSend<ReportExplanation>("/api/ai/explain-report", "POST", {
        type: reportId,
        ...(asOfMode ? { asOf: appliedEnd } : { start: appliedStart, end: appliedEnd }),
        ...(appliedCurrency ? { currency: appliedCurrency } : {}),
        ...(hasMethod ? { method: appliedMethod } : {}),
        ...(appliedCompare ? { compare: appliedCompare } : {}),
        ...(appliedAccount ? { account: appliedAccount } : {}),
        tier: "pro",
      });
      setExplanation(res);
    } catch (err) {
      toast(errorMessage(err, "Could not explain this report with Gemini"), "error");
    } finally {
      setExplaining(false);
    }
  };

  const handlePresetChange = (val: string) => {
    setDraftPreset(val);
    const found = DATE_PRESETS.find((p) => p.value === val);
    if (found && val !== "custom") {
      setDraftStart(found.start);
      setDraftEnd(found.end);
    }
  };

  const handleResetSettings = () => {
    setDraftPreset("thisYear");
    setDraftStart(thisYear.start);
    setDraftEnd(defaultEnd);
    setDraftMethod("accrual");
    setDraftCurrency("");
    setDraftCompare("");
    applySearch({});
    toast("Report settings reset to defaults", "success");
  };

  const handleApplySettings = () => {
    if (draftError) {
      toast(draftError, "error");
      return;
    }
    const next: ReportSearch = {};
    if (asOfMode) {
      if (draftEnd !== today) next.asOf = draftEnd;
    } else if (draftPreset === "custom") {
      next.start = draftStart;
      next.end = draftEnd;
    } else if (draftPreset !== "thisYear") {
      next.preset = draftPreset;
    }
    if (draftMethod === "cash") next.method = "cash";
    if (draftCurrency) next.currency = draftCurrency;
    if (draftCompare && reportId === "profit-loss") next.compare = draftCompare;
    if (appliedAccount) next.account = appliedAccount;
    if (appliedRecord) next.record = appliedRecord;
    applySearch(next);
    setDrawerOpenState(false);
    toast(
      `Applied ${draftCurrency || profile.currency} (${draftMethod === "cash" ? "Cash" : "Accrual"})`,
      "success",
    );
  };

  const { data, isLoading } = useQuery({
    queryKey: [
      "report",
      reportId,
      appliedStart,
      appliedEnd,
      appliedCurrency,
      appliedMethod,
      appliedCompare,
      appliedAccount,
      appliedRecord,
    ],
    queryFn: () => {
      const qs = new URLSearchParams(
        asOfMode
          ? { asOf: appliedEnd, end: appliedEnd, method: appliedMethod }
          : { start: appliedStart, end: appliedEnd, method: appliedMethod },
      );
      if (appliedCurrency) qs.set("currency", appliedCurrency);
      if (appliedCompare) qs.set("compare", appliedCompare);
      if (appliedAccount) qs.set("account", appliedAccount);
      if (appliedRecord) qs.set("record", appliedRecord);
      return apiGet<Report>(`/api/reports/${reportId}?${qs.toString()}`);
    },
  });

  const cur = data?.currency || appliedCurrency || profile.currency;
  const currencyOptions = (
    data?.availableCurrencies?.length ? data.availableCurrencies : [cur]
  ).map((c) => ({
    value: c,
    label: currencyLabel(c),
  }));
  const isProfitLoss = reportId === "profit-loss";
  const isWideReport =
    (data?.columns?.length ?? 0) > 6 ||
    isProfitLoss ||
    reportId === "revenue-by-client" ||
    reportId === "recurring-revenue";
  const isSheetExpanded = expanded || isWideReport;

  const handleExportCsv = () => {
    setMoreActionsOpen(false);
    if (!data) return;
    // Keep the grouping (client, account, category...) by carrying each section label
    // into a "Group" column instead of dropping section rows.
    // One pass, so each row gets the section above it (not the last section of the report).
    let group = "";
    const csvRows: Array<Record<string, string | number>> = [];
    for (const r of data.rows) {
      if (r.kind === "section") {
        group = r.label;
        if (!r.cells.some((c) => c !== "" && c !== null && c !== undefined)) continue;
      }
      const entries: Array<[string, string | number]> = [
        ["Group", r.kind === "section" ? r.label : group],
        [data.columns[0]?.label || "Account / Item", r.label],
        ...r.cells.map((c, i): [string, string | number] => [
          data.columns[i + 1]?.label ?? `Col ${i + 1}`,
          c,
        ]),
      ];
      csvRows.push(Object.fromEntries(entries));
    }
    exportCsv(
      asOfMode
        ? `${reportId}-as-of-${appliedEnd}-${cur}`
        : `${reportId}-${appliedStart}-to-${appliedEnd}-${cur}`,
      csvRows,
    );
    toast("Exported report for Excel (CSV)", "success");
  };

  const handlePrint = () => {
    setMoreActionsOpen(false);
    window.print();
  };

  const renderCell = (row: ReportRow, cell: string | number, colIdx: number) => {
    const col = data?.columns[colIdx + 1];
    if (cell === "" || cell === null || cell === undefined) return "";

    if (row.badgeCells) {
      return String(cell);
    }

    if (col?.num && typeof cell === "number") {
      if (row.kind === "total") {
        // Total labels already name the currency ("Net Profit (USD)"), so no code suffix here.
        return formatMoney2(cell, cur);
      }
      if (row.kind === "subtotal") {
        return formatMoney2(cell, cur);
      }
      if (isProfitLoss) {
        return formatNumber2(cell);
      }
      return money(cell, cur);
    }

    return String(cell);
  };

  return (
    <div style={{ position: "relative", paddingBottom: 64 }}>
      {/* Print only the report sheet (no app chrome, sidebar or toolbars). */}
      <style media="print">{reportPrintCss(isWideReport || (data?.columns.length ?? 0) > 5)}</style>
      {/* Top Header */}
      <div
        style={{
          maxWidth: isSheetExpanded ? "100%" : 880,
          margin: "0 auto 18px",
        }}
      >
        <button
          type="button"
          onClick={() => navigate({ to: "/reports" })}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            background: "none",
            border: 0,
            padding: 0,
            color: "var(--accent)",
            fontSize: 14,
            fontWeight: 600,
            cursor: "pointer",
            marginBottom: 8,
          }}
        >
          <ChevronLeft size={16} strokeWidth={2.4} />
          <span>Reports</span>
        </button>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
            flexWrap: "wrap",
          }}
        >
          <h1
            style={{
              margin: 0,
              fontSize: 32,
              fontWeight: 800,
              color: "var(--text)",
              letterSpacing: "-0.02em",
            }}
          >
            {data?.title ?? def.title}
          </h1>

          <div className="actions" style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button
              type="button"
              className="btn sm ai-obsidian-btn no-print"
              disabled={explaining || isLoading}
              onClick={handleExplainReport}
            >
              {explaining ? "Reading the report…" : "Explain this report"}
            </button>
            {/* More Actions dropdown */}
            <div style={{ position: "relative" }}>
              <button
                type="button"
                className="btn sm"
                onClick={() => setMoreActionsOpen((o) => !o)}
              >
                <span>More Actions</span>
                <ChevronDown size={15} />
              </button>

              {moreActionsOpen && (
                <>
                  <div
                    style={{ position: "fixed", inset: 0, zIndex: 80 }}
                    onClick={() => setMoreActionsOpen(false)}
                  />
                  <div
                    style={{
                      position: "absolute",
                      right: 0,
                      top: "calc(100% + 4px)",
                      background: "#ffffff",
                      border: "1px solid var(--border-strong)",
                      borderRadius: 6,
                      boxShadow: "0 10px 25px rgba(15, 23, 42, 0.12)",
                      minWidth: 220,
                      zIndex: 90,
                      padding: "6px 0",
                    }}
                  >
                    <button
                      type="button"
                      onClick={handleExportCsv}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "9px 16px",
                        background: "none",
                        border: 0,
                        textAlign: "left",
                        fontSize: 13.5,
                        color: "var(--text)",
                        cursor: "pointer",
                      }}
                    >
                      <FileSpreadsheet size={16} style={{ color: "var(--accent)" }} />
                      <span>Export for Excel (CSV)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handlePrint}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "9px 16px",
                        background: "none",
                        border: 0,
                        textAlign: "left",
                        fontSize: 13.5,
                        color: "var(--text)",
                        cursor: "pointer",
                      }}
                    >
                      <Printer size={16} style={{ color: "var(--accent)" }} />
                      <span>Print / Save as PDF</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Right-Edge < ⚙️ Settings Drawer Toggle Button */}
      <button
        type="button"
        onClick={() => setDrawerOpen((o) => !o)}
        aria-label="Report Settings"
        title="Report Settings (Date Range, Accounting Method, Currency)"
        style={{
          position: "fixed",
          top: 152,
          right: 0,
          zIndex: 75,
          display: "inline-flex",
          alignItems: "center",
          gap: 4,
          background: "#ffffff",
          border: "1px solid var(--border-strong)",
          borderRight: 0,
          borderRadius: "6px 0 0 6px",
          padding: "8px 10px",
          color: "var(--text-muted)",
          cursor: "pointer",
          boxShadow: "0 2px 6px rgba(15, 23, 42, 0.08)",
        }}
      >
        <ChevronLeft size={16} />
        <Settings size={18} />
      </button>

      {/* AI Financial Commentary panel (hidden when printing) */}
      {explanation ? (
        <section
          className="ai-report-explainer no-print"
          style={{ maxWidth: isSheetExpanded ? "100%" : 880, margin: "0 auto 20px" }}
        >
          <div className="ai-report-explainer-head">
            <div>
              <div className="ai-hub-kicker">Commentary from {explanation.model}</div>
              <h3>{explanation.headline}</h3>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {agent ? (
                <button
                  type="button"
                  className="btn sm btn-secondary"
                  onClick={() =>
                    agent.ask(
                      `Follow up on our ${data?.title ?? def.title} (${appliedStart} to ${appliedEnd}): explain the biggest variance drivers in more detail.`,
                      { openDrawer: true, tier: "pro" },
                    )
                  }
                >
                  Follow up in Copilot
                </button>
              ) : null}
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setExplanation(null)}
                aria-label="Dismiss commentary"
              >
                <X size={15} />
              </button>
            </div>
          </div>
          <p className="ai-report-explainer-summary">{explanation.summary}</p>
          {explanation.keyDrivers.length > 0 ? (
            <div className="ai-highlights-grid" style={{ marginTop: 12 }}>
              {explanation.keyDrivers.map((d, i) => (
                <div
                  key={i}
                  className={`ai-highlight-card is-${d.direction === "up" ? "positive" : d.direction === "down" ? "risk" : "opportunity"}`}
                >
                  <div className="ai-highlight-title">{d.label}</div>
                  <p className="ai-highlight-detail">{d.insight}</p>
                </div>
              ))}
            </div>
          ) : null}
          {explanation.watchItems.length > 0 ? (
            <div className="ai-report-watch">
              <strong>Watch items:</strong> {explanation.watchItems.join(" · ")}
            </div>
          ) : null}
          {explanation.taxAndCashNotes ? (
            <div className="ai-report-watch">
              <strong>Tax &amp; cash note:</strong> {explanation.taxAndCashNotes}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Centered White Paper Report Sheet (max-width: 880px, or 100% when Expand is toggled or >6 columns) */}
      <div
        className="ui-paper-sheet report-print-area"
        style={{
          maxWidth: isSheetExpanded ? "100%" : 880,
          margin: "0 auto",
          background: "#ffffff",
          border: "1px solid var(--border-strong)",
          borderRadius: 8,
          boxShadow: "0 2px 8px rgba(15, 23, 42, 0.05)",
          padding: isWideReport ? "28px 16px 40px" : "42px 44px 56px",
          minHeight: 740,
          display: "flex",
          flexDirection: "column",
          transition: "max-width 0.2s ease",
        }}
      >
        {/* Paper Header */}
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 16,
            marginBottom: 28,
          }}
        >
          <div>
            <h2
              style={{
                margin: "0 0 8px 0",
                fontSize: 28,
                fontWeight: 700,
                color: "var(--accent)",
                letterSpacing: "-0.01em",
              }}
            >
              {data?.title ?? def.title}
            </h2>
            <div style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.45 }}>
              {data?.companyName || profile.name || "Your Company"}
            </div>
            <div style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.45 }}>
              {data?.subtitle ??
                (appliedMethod === "cash"
                  ? `Payments Collected (${cur})`
                  : `Income Billed (${cur})`)}
            </div>
            {appliedAccount ? (
              <div className="no-print" style={{ fontSize: 13 }}>
                <button
                  type="button"
                  className="btn sm ghost"
                  onClick={() => applySearch({ ...search, account: undefined })}
                >
                  Show all accounts
                </button>
              </div>
            ) : null}
            {appliedRecord ? (
              <div className="no-print" style={{ fontSize: 13 }}>
                <button
                  type="button"
                  className="btn sm ghost"
                  onClick={() => applySearch({ ...search, record: undefined })}
                >
                  Show all records
                </button>
              </div>
            ) : null}
            <div style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.45 }}>
              {data?.dateRangeLabel ??
                (asOfMode ? `As of ${appliedEnd}` : `For ${appliedStart} - ${appliedEnd}`)}
            </div>
          </div>

          <div className="no-print" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              style={{
                background: "var(--wash)",
                color: "var(--text-muted)",
                border: "1px solid var(--border-strong)",
                borderRadius: 999,
                padding: "5px 12px",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <Settings size={13} />
              <span>
                {hasMethod ? `${cur} · ${appliedMethod === "cash" ? "Cash" : "Accrual"}` : cur}
              </span>
            </button>

            {/* Top-right ↗ Expand pill button */}
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              style={{
                background: "var(--text-faint)",
                color: "#ffffff",
                border: 0,
                borderRadius: 999,
                padding: "5px 14px",
                fontSize: 12.5,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              {isSheetExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              <span>{isSheetExpanded ? "Collapse" : "Expand"}</span>
            </button>
          </div>
        </div>

        {/* Report Table */}
        {isLoading ? (
          <Loading />
        ) : !data || data.rows.length === 0 ? (
          <EmptyState message={data?.subtitle ?? "No data for this period."} />
        ) : (
          <div
            className="report-table-scroll"
            style={{
              overflowX: "auto",
              borderBottom: "1px solid var(--border)",
              paddingBottom: 6,
            }}
          >
            <table
              className={data.columns.length > 6 ? "ui-report-table--compact" : undefined}
              style={{
                width: "100%",
                minWidth: 0,
                borderCollapse: "collapse",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <thead>
                <tr>
                  {data.columns.map((col, idx) => {
                    const compact = data.columns.length > 6;
                    return (
                      <th
                        key={col.key}
                        style={{
                          // Same alignment as the column's cells: numbers right, text left.
                          textAlign: idx === 0 || !col.num ? "left" : "right",
                          color: "var(--accent)",
                          fontSize: compact ? 11.5 : 12.5,
                          fontWeight: 600,
                          padding: compact ? "7px 4px" : "8px 12px",
                          borderBottom: "3px solid var(--accent)",
                          whiteSpace: "nowrap",
                          position: idx === 0 ? "sticky" : undefined,
                          left: idx === 0 ? 0 : undefined,
                          background: idx === 0 ? "#ffffff" : undefined,
                          zIndex: idx === 0 ? 1 : undefined,
                        }}
                      >
                        {col.label}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row, rIdx) => {
                  const compact = data.columns.length > 6;
                  const isSection = row.kind === "section";
                  const isSubtotal = row.kind === "subtotal";
                  const isTotal = row.kind === "total";
                  const indentPx = compact
                    ? row.indentLevel === 2
                      ? 26
                      : row.indentLevel === 1 || row.indent
                        ? 10
                        : 2
                    : row.indentLevel === 2
                      ? 44
                      : row.indentLevel === 1 || row.indent
                        ? 24
                        : 8;

                  return (
                    <tr
                      key={rIdx}
                      style={{
                        borderTop: isTotal
                          ? "3px double var(--border-strong)"
                          : isSubtotal
                            ? "1px solid var(--border-strong)"
                            : undefined,
                        borderBottom: isTotal
                          ? "3px double var(--text)"
                          : "1px solid var(--border)",
                      }}
                    >
                      <td
                        style={{
                          padding: isSection
                            ? compact
                              ? "12px 4px 5px 2px"
                              : "18px 8px 8px 8px"
                            : compact
                              ? `7px 6px 7px ${indentPx}px`
                              : `9px 12px 9px ${indentPx}px`,
                          fontWeight: isSection || isSubtotal || isTotal ? 700 : 400,
                          fontSize: compact ? 11.5 : isTotal ? 13.5 : 13,
                          color: "var(--text)",
                          whiteSpace: "nowrap",
                          position: "sticky",
                          left: 0,
                          background: "#ffffff",
                          zIndex: 1,
                        }}
                      >
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 5,
                          }}
                        >
                          {row.icon === "cogs" && (
                            <FileText
                              size={12}
                              style={{ color: "var(--text-muted)", flexShrink: 0 }}
                            />
                          )}
                          <span>{row.label}</span>
                        </span>
                      </td>

                      {row.cells.map((cell, cIdx) => {
                        const col = data.columns[cIdx + 1];
                        const isNum = Boolean(col?.num);
                        const numVal = typeof cell === "number" ? cell : Number(cell);
                        const isPositiveClickable =
                          Boolean(row.clickable) && Number.isFinite(numVal) && numVal !== 0;
                        const isGreenMargin =
                          Boolean(row.badgeCells) &&
                          typeof cell === "string" &&
                          cell !== "0%" &&
                          !cell.startsWith("-");

                        return (
                          <td
                            key={cIdx}
                            onClick={() => {
                              if (isPositiveClickable && row.href) {
                                navigate({ to: row.href });
                              }
                            }}
                            style={{
                              padding: isSection
                                ? compact
                                  ? "12px 4px 5px"
                                  : "18px 12px 8px"
                                : compact
                                  ? "7px 4px"
                                  : "9px 12px",
                              textAlign: isNum || row.badgeCells ? "right" : "left",
                              fontWeight: isSubtotal || isTotal || row.badgeCells ? 700 : 400,
                              fontSize: compact ? 11.5 : isTotal ? 13.5 : 13,
                              color: isGreenMargin
                                ? "var(--green)"
                                : isPositiveClickable
                                  ? "var(--accent)"
                                  : "var(--text)",
                              cursor: isPositiveClickable ? "pointer" : "default",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {renderCell(row, cell, cIdx)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Footnotes at the bottom of the paper sheet */}
        {data?.footnotes && data.footnotes.length > 0 && (
          <div
            style={{
              marginTop: "auto",
              paddingTop: 56,
              display: "flex",
              flexDirection: "column",
              gap: 12,
              maxWidth: 680,
            }}
          >
            {data.footnotes.map((fn, idx) => (
              <p
                key={idx}
                style={{
                  margin: 0,
                  fontSize: 12.5,
                  color: "var(--text-faint)",
                  lineHeight: 1.5,
                }}
              >
                {fn}
              </p>
            ))}
          </div>
        )}
      </div>

      {/* Right-Hand Slide-Out Report Settings Panel (⚙️ Settings) */}
      {drawerOpen && (
        <>
          <div
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(15, 23, 42, 0.18)",
              zIndex: 110,
            }}
            onClick={() => setDrawerOpen(false)}
          />
          <aside
            aria-label="Report Settings"
            style={{
              position: "fixed",
              top: 0,
              right: 0,
              bottom: 0,
              width: 360,
              maxWidth: "92vw",
              background: "#ffffff",
              borderLeft: "1px solid var(--border-strong)",
              boxShadow: "-8px 0 28px rgba(15, 23, 42, 0.14)",
              zIndex: 120,
              display: "flex",
              flexDirection: "column",
            }}
          >
            {/* Drawer Header */}
            <div
              style={{
                padding: "18px 22px",
                borderBottom: "1px solid var(--border)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <h3
                  style={{
                    margin: 0,
                    fontSize: 18,
                    fontWeight: 800,
                    color: "var(--text)",
                  }}
                >
                  Settings
                </h3>
                <button
                  type="button"
                  onClick={handleResetSettings}
                  style={{
                    background: "none",
                    border: 0,
                    padding: 0,
                    color: "var(--accent)",
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Reset all
                </button>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close settings"
                style={{
                  background: "none",
                  border: 0,
                  color: "var(--text-faint)",
                  cursor: "pointer",
                  padding: 4,
                }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Drawer Body */}
            <div
              style={{
                padding: "20px 22px",
                overflowY: "auto",
                flex: 1,
                display: "flex",
                flexDirection: "column",
                gap: 20,
              }}
            >
              {/* Point-in-time reports: a single "as of" date */}
              {asOfMode ? (
                <div>
                  <label
                    htmlFor="report-as-of"
                    style={{
                      display: "block",
                      fontSize: 13,
                      fontWeight: 700,
                      color: "var(--text)",
                      marginBottom: 6,
                    }}
                  >
                    As of
                  </label>
                  <input
                    id="report-as-of"
                    type="date"
                    className="input"
                    value={draftEnd}
                    onChange={(e) => setDraftEnd(e.target.value)}
                    style={{ width: "100%" }}
                  />
                  <div style={{ fontSize: 11.5, color: "var(--text-faint)", marginTop: 6 }}>
                    Balances include every transaction up to and including this date.
                  </div>
                  {draftError && (
                    <div role="alert" style={{ fontSize: 12, color: "var(--red)", marginTop: 6 }}>
                      {draftError}
                    </div>
                  )}
                </div>
              ) : (
                /* Date Range Preset */
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 13,
                      fontWeight: 700,
                      color: "var(--text)",
                      marginBottom: 6,
                    }}
                  >
                    Date Range
                  </label>
                  <select
                    className="input"
                    value={draftPreset}
                    onChange={(e) => handlePresetChange(e.target.value)}
                    style={{ width: "100%" }}
                  >
                    {DATE_PRESETS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: 10,
                      marginTop: 10,
                    }}
                  >
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: 11.5,
                          color: "var(--text-faint)",
                          marginBottom: 4,
                        }}
                      >
                        Start Date
                      </label>
                      <input
                        type="date"
                        className="input"
                        value={draftStart}
                        onChange={(e) => {
                          setDraftPreset("custom");
                          setDraftStart(e.target.value);
                        }}
                      />
                    </div>
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: 11.5,
                          color: "var(--text-faint)",
                          marginBottom: 4,
                        }}
                      >
                        End Date
                      </label>
                      <input
                        type="date"
                        className="input"
                        value={draftEnd}
                        onChange={(e) => {
                          setDraftPreset("custom");
                          setDraftEnd(e.target.value);
                        }}
                      />
                    </div>
                  </div>
                  {draftError && (
                    <div role="alert" style={{ fontSize: 12, color: "var(--red)", marginTop: 8 }}>
                      {draftError}
                    </div>
                  )}
                </div>
              )}

              {/* Accounting Method (only for reports it changes) */}
              {hasMethod && (
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 13,
                      fontWeight: 700,
                      color: "var(--text)",
                      marginBottom: 8,
                    }}
                  >
                    Accounting Method
                  </label>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 10,
                        padding: "10px 12px",
                        border:
                          draftMethod === "accrual"
                            ? "1.5px solid var(--accent)"
                            : "1px solid var(--border-strong)",
                        background: draftMethod === "accrual" ? "var(--accent-soft)" : "#ffffff",
                        borderRadius: 6,
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="radio"
                        name="accountingMethod"
                        checked={draftMethod === "accrual"}
                        onChange={() => setDraftMethod("accrual")}
                        style={{ marginTop: 3 }}
                      />
                      <div>
                        <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text)" }}>
                          Accrual (Income Billed)
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-faint)" }}>
                          Includes invoices and expenses as soon as they are issued
                        </div>
                      </div>
                    </label>

                    <label
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 10,
                        padding: "10px 12px",
                        border:
                          draftMethod === "cash"
                            ? "1.5px solid var(--accent)"
                            : "1px solid var(--border-strong)",
                        background: draftMethod === "cash" ? "var(--accent-soft)" : "#ffffff",
                        borderRadius: 6,
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="radio"
                        name="accountingMethod"
                        checked={draftMethod === "cash"}
                        onChange={() => setDraftMethod("cash")}
                        style={{ marginTop: 3 }}
                      />
                      <div>
                        <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text)" }}>
                          Cash (Payments Collected)
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-faint)" }}>
                          Includes income only when payments are collected
                        </div>
                      </div>
                    </label>
                  </div>
                </div>
              )}

              {/* Compare (Profit and Loss only) */}
              {reportId === "profit-loss" && (
                <div>
                  <label
                    htmlFor="report-compare"
                    style={{
                      display: "block",
                      fontSize: 13,
                      fontWeight: 700,
                      color: "var(--text)",
                      marginBottom: 6,
                    }}
                  >
                    Compare Totals
                  </label>
                  <select
                    id="report-compare"
                    className="input"
                    value={draftCompare}
                    onChange={(e) => setDraftCompare(e.target.value as ReportCompare | "")}
                    style={{ width: "100%" }}
                  >
                    <option value="">Don't compare</option>
                    <option value="previous-period">Previous Period</option>
                    <option value="previous-year">Previous Year</option>
                  </select>
                </div>
              )}

              {/* Currency Selector */}
              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: 13,
                    fontWeight: 700,
                    color: "var(--text)",
                    marginBottom: 6,
                  }}
                >
                  Currency
                </label>
                <select
                  className="input"
                  value={draftCurrency || cur}
                  onChange={(e) => setDraftCurrency(e.target.value)}
                  style={{ width: "100%" }}
                >
                  {currencyOptions.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Drawer Footer */}
            <div
              style={{
                padding: "14px 22px",
                borderTop: "1px solid var(--border)",
                display: "flex",
                justifyContent: "flex-end",
                gap: 10,
              }}
            >
              <button type="button" className="btn" onClick={() => setDrawerOpen(false)}>
                Close
              </button>
              <button
                type="button"
                onClick={handleApplySettings}
                disabled={Boolean(draftError)}
                style={{
                  opacity: draftError ? 0.5 : 1,
                  background: "var(--green)",
                  color: "#ffffff",
                  border: "1px solid var(--green)",
                  borderRadius: 5,
                  padding: "8px 22px",
                  fontSize: 14,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Apply
              </button>
            </div>
          </aside>
        </>
      )}
    </div>
  );
}
