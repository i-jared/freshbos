import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  Clock,
  FileText,
  Landmark,
  PieChart,
  Plus,
  RefreshCw,
  TrendingUp,
} from "lucide-react";
import type { CashForecastReport, CloseReadinessReport } from "../../server/ai/intelligence";
import { apiGet, useExpenses, useResourceList } from "../lib/api";
import { useCanRead } from "../lib/can";
import type { ExpenseRow, GenericRow, InvoiceRow, PaymentRow } from "../lib/api";
import { Dropdown, Loading } from "../components/ui";
import { defaultCurrency, defaultLocale, formatDate, formatDuration, money } from "../lib/format";
import { useBusinessProfile, useToday } from "../lib/business";
import { fromMinor, toMinor } from "../../shared/business";
import { fiscalYearOf, fiscalYearRange } from "../../shared/fiscal-year";
import {
  compactNumber,
  currenciesInUse,
  inPeriod,
  loadHiddenWidgets,
  moneyWhole as moneyWholeIn,
  niceCeil,
  niceTicks,
  saveHiddenWidgets,
  fiscalYearsInData,
} from "./reporting/dashboard-utils";
import {
  connectionLabel,
  NoBankConnections,
  relativeTime,
  statusBadge,
} from "./reporting/bank-connections";
import type { BankConnectionRow } from "./reporting/bank-connections";
import { GettingStartedCard } from "./reporting/getting-started";
import { AttentionList, CashOutlook, HomeBrief } from "./reporting/home-brief";
import { useSession } from "../lib/session";
import { useProfitLossYear, useRevenueStreams } from "./reporting/dashboard-data";
import type { DashboardProfitLoss } from "./reporting/dashboard-data";
import { AGING_RANGES } from "../lib/invoice-search";
import { summarizeReceivables } from "../../shared/receivables";

/** "Jan 1, 2026 to Dec 31, 2026" (fiscal year `year`) in the business locale. */
function yearRange(year: number | string, startMonth: number, separator = " to "): string {
  const r = fiscalYearRange(year, startMonth);
  return `${formatDate(r.start)}${separator}${formatDate(r.end)}`;
}

const EMPTY_PL: DashboardProfitLoss = {
  months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map(
    (label) => ({
      label,
      income: 0,
      expenses: 0,
      net: 0,
    }),
  ),
  totalIncome: 0,
  totalExpenses: 0,
  netProfit: 0,
};

type CurrencyCode = string;

// Same ranges as the invoices list's ?aging= filter, so each bucket links to its invoices.
const AGING_BUCKET_DEFS = AGING_RANGES.map((range) => ({ ...range, color: "var(--red-line)" }));

/**
 * Ranked shares of a total (revenue by client, spending by category). Every row is labelled, so the
 * bars share one ink tone: colour would only repeat what the names already say.
 */
function BarList({
  rows,
  currency,
}: {
  rows: Array<{ name: string; amount: number; pct: number }>;
  currency: string;
}) {
  return (
    <ul className="bar-list">
      {rows.map((row) => (
        <li key={row.name}>
          <span className="bar-list-name">{row.name}</span>
          <span className="bar-list-track" aria-hidden="true">
            <span className="bar-list-fill" style={{ width: `${Math.max(1, row.pct)}%` }} />
          </span>
          <span className="bar-list-pct">{row.pct.toFixed(1)}%</span>
          <span className="bar-list-amount">{money(row.amount, currency)}</span>
        </li>
      ))}
    </ul>
  );
}

function moneyWhole(value: number, currency: string): string {
  return moneyWholeIn(value, currency, defaultLocale());
}

export function DashboardPage() {
  const [editMode, setEditMode] = useState(false);
  // Widget visibility is a per-browser preference, persisted so it survives reloads.
  const [hiddenWidgets, setHiddenWidgets] = useState<Record<string, boolean>>(loadHiddenWidgets);
  useEffect(() => saveHiddenWidgets(hiddenWidgets), [hiddenWidgets]);

  const profile = useBusinessProfile();
  const today = useToday();
  const fiscalStart = profile.fiscalYearStartMonth;
  const currentYear = String(fiscalYearOf(today, fiscalStart));
  const baseCurrency = profile.currency;

  // Independent currency / filter state per widget. Empty means "business default"
  // (base currency / current year) so the defaults follow the business profile once it loads.
  const [outstandingCurrencySel, setOutstandingCurrency] = useState<CurrencyCode>("");
  const [plCurrencySel, setPlCurrency] = useState<CurrencyCode>("");
  const [plYearSel, setPlYear] = useState<string>("");
  const [plAccountingMethod, setPlAccountingMethod] = useState<"accrual" | "cash">("accrual");
  const [spendingCurrencySel, setSpendingCurrency] = useState<CurrencyCode>("");
  const [spendingPeriodSel, setSpendingPeriod] = useState<string>("");
  const [unbilledPeriodSel, setUnbilledPeriod] = useState<string>("");
  const outstandingCurrency = outstandingCurrencySel || baseCurrency;
  const plCurrency = plCurrencySel || baseCurrency;
  const spendingCurrency = spendingCurrencySel || baseCurrency;
  const plYear = plYearSel || currentYear;
  const spendingPeriod = spendingPeriodSel || currentYear;
  const unbilledPeriod = unbilledPeriodSel || currentYear;

  // Archived invoices too: an archived unpaid invoice is still owed (src/shared/receivables.ts).
  const invoices = useResourceList<InvoiceRow>("invoices", undefined, {
    list: { includeArchived: true },
  });
  const payments = useResourceList<PaymentRow>("payments");
  const expenses = useExpenses();
  const expenseCategories = useResourceList<GenericRow>("expenseCategories");
  const timeEntries = useResourceList<GenericRow>("timeEntries");
  const bankConnections = useResourceList<BankConnectionRow>("bankConnections");
  // Members without the Banking module (managers) can't open Bank Connections: no card for them.
  const canSeeBanking = useCanRead()("/api/resources/bankConnections");
  const canSeeAi = useCanRead()("/api/ai/close-readiness");
  const firstName = useSession().state?.user?.firstName ?? "";
  const closeQuery = useQuery({
    queryKey: ["ai", "close-readiness", baseCurrency],
    queryFn: () =>
      apiGet<CloseReadinessReport>(
        `/api/ai/close-readiness?currency=${encodeURIComponent(baseCurrency)}`,
      ),
    enabled: canSeeAi,
    staleTime: 60_000,
    meta: { silentError: true },
  });
  const forecastQuery = useQuery({
    queryKey: ["ai", "cash-forecast", baseCurrency],
    queryFn: () =>
      apiGet<CashForecastReport>(
        `/api/ai/cash-forecast?weeks=13&currency=${encodeURIComponent(baseCurrency)}`,
      ),
    enabled: canSeeAi,
    staleTime: 60_000,
    meta: { silentError: true },
  });
  const clients = useResourceList<GenericRow>("clients");

  // Fresh install: no clients, invoices or expenses yet → show the getting-started card.
  const dataLoaded = !clients.isLoading && !invoices.isLoading && !expenses.isLoading;
  const isEmptyBusiness =
    dataLoaded &&
    (clients.data ?? []).length === 0 &&
    (invoices.data ?? []).length === 0 &&
    (expenses.data ?? []).length === 0;

  const currencyOptions = useMemo(
    () =>
      currenciesInUse(
        baseCurrency,
        (invoices.data ?? []).map((i) => i.currencyCode),
        (payments.data ?? []).map((p) => p.currencyCode),
        (expenses.data ?? []).map((e) => e.currencyCode ?? e.currency_code),
      ),
    [baseCurrency, invoices.data, payments.data, expenses.data],
  );
  const yearOptions = useMemo(
    () =>
      fiscalYearsInData(
        currentYear,
        fiscalStart,
        (invoices.data ?? []).map((i) => i.createDate),
        (payments.data ?? []).map((p) => p.date),
        (expenses.data ?? []).map((e) => e.date),
        (timeEntries.data ?? []).map((t) => t.startDate),
      ),
    [currentYear, fiscalStart, invoices.data, payments.data, expenses.data, timeEntries.data],
  );

  const toggleWidget = (id: string) => {
    setHiddenWidgets((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="home">
      <HomeBrief
        close={canSeeAi ? closeQuery.data : undefined}
        firstName={firstName}
        actions={
          <>
            <button type="button" className="btn ghost sm" onClick={() => setEditMode((v) => !v)}>
              {editMode ? "Done" : "Customize"}
            </button>
            <Dropdown label="New">
              <Link to="/invoices/new">
                <FileText size={15} /> Invoice
              </Link>
              <Link to="/recurring-templates/new">
                <RefreshCw size={15} /> Recurring Template
              </Link>
              <Link to="/estimates/new">
                <FileText size={15} /> Estimate
              </Link>
              <Link to="/expenses/new">
                <PieChart size={15} /> Expense
              </Link>
              <Link to="/clients/new">
                <Plus size={15} /> Client
              </Link>
              <Link to="/projects/new">
                <TrendingUp size={15} /> Project
              </Link>
              <Link to="/time-tracking">
                <Clock size={15} /> Time Entry
              </Link>
              <Link to="/bills/new">
                <FileText size={15} /> Bill
              </Link>
              <Link to="/vendors/new">
                <Landmark size={15} /> Vendor
              </Link>
            </Dropdown>
          </>
        }
      />

      {editMode && (
        <div className="home-customize">
          <p>Choose which figures appear below. This is remembered on this browser.</p>
          <div className="home-customize-toggles">
            {[
              { id: "outstanding", label: "Outstanding Invoices" },
              { id: "bank", label: "Bank Connections" },
              { id: "pl", label: "Profit and Loss" },
              { id: "revenue", label: "Revenue Streams" },
              { id: "spending", label: "Spending" },
              { id: "unbilled", label: "Unbilled Time" },
            ].map((w) => {
              const visible = !hiddenWidgets[w.id];
              return (
                <button
                  key={w.id}
                  type="button"
                  className={`btn sm ${visible ? "primary" : ""}`}
                  aria-pressed={visible}
                  onClick={() => toggleWidget(w.id)}
                >
                  {w.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {canSeeAi && closeQuery.data ? (
        <div className="home-grid">
          <AttentionList close={closeQuery.data} />
          {forecastQuery.data ? <CashOutlook forecast={forecastQuery.data} /> : null}
        </div>
      ) : null}

      <div className="home-widgets">
        {isEmptyBusiness && (
          <GettingStartedCard
            state={{
              profileComplete: Boolean(profile.name && profile.currency && profile.timezone),
              hasClients: false,
              hasInvoices: false,
              hasExpenses: false,
            }}
          />
        )}
        {!hiddenWidgets.outstanding && (
          <OutstandingInvoicesCard
            invoices={invoices.data ?? []}
            loading={invoices.isLoading}
            currency={outstandingCurrency}
            currencyOptions={currencyOptions}
            today={today}
            onCurrencyChange={(c) => {
              setOutstandingCurrency(c);
            }}
          />
        )}

        {!hiddenWidgets.bank && canSeeBanking && (
          <BankConnectionsCard
            connections={bankConnections.data ?? []}
            loading={bankConnections.isLoading}
          />
        )}

        {!hiddenWidgets.pl && (
          <ProfitAndLossCard
            currency={plCurrency}
            currencyOptions={currencyOptions}
            onCurrencyChange={setPlCurrency}
            year={plYear}
            yearOptions={yearOptions}
            onYearChange={setPlYear}
            method={plAccountingMethod}
            onMethodChange={setPlAccountingMethod}
            onOpenEditDashboard={() => setEditMode(true)}
          />
        )}

        {!hiddenWidgets.revenue && <RevenueStreamsCard currency={plCurrency} year={plYear} />}

        {!hiddenWidgets.spending && (
          <SpendingCard
            expenses={expenses.data ?? []}
            categories={expenseCategories.data ?? []}
            loading={expenses.isLoading}
            currency={spendingCurrency}
            currencyOptions={currencyOptions}
            onCurrencyChange={setSpendingCurrency}
            period={spendingPeriod}
            yearOptions={yearOptions}
            onPeriodChange={setSpendingPeriod}
          />
        )}

        {!hiddenWidgets.unbilled && (
          <UnbilledTimeCard
            currency={baseCurrency}
            period={unbilledPeriod}
            yearOptions={yearOptions}
            onPeriodChange={setUnbilledPeriod}
          />
        )}
      </div>
    </div>
  );
}

/* ============================================================================
   1. Outstanding Invoices Card
   ============================================================================ */

function OutstandingInvoicesCard({
  invoices,
  loading,
  currency,
  currencyOptions,
  today,
  onCurrencyChange,
}: {
  invoices: InvoiceRow[];
  loading: boolean;
  currency: CurrencyCode;
  currencyOptions: string[];
  today: string;
  onCurrencyChange: (c: CurrencyCode) => void;
}) {
  const stats = useMemo(
    () => computeOutstandingByCurrency(invoices, currency, today),
    [invoices, currency, today],
  );

  // Scale markers computed from the data (nice round numbers above the total)
  const scaleConfig = useMemo(() => {
    const { max, ticks } = niceTicks(Math.max(stats.total, 1), 4);
    return {
      max,
      markers: ticks
        .slice(0, -1)
        .map((v) => ({ val: v, label: compactNumber(v, defaultLocale()) })),
    };
  }, [stats.total]);

  const overduePct = Math.min(100, (stats.overdue / scaleConfig.max) * 100);
  const currentOutstandingPct = Math.min(
    100 - overduePct,
    (stats.notYetOverdue / scaleConfig.max) * 100,
  );

  // Display headline (e.g. $12.3k / $12,345)
  const headlineWhole = moneyWhole(stats.total, currency);

  return (
    <section aria-label="Outstanding Invoices">
      {/* Section Header Row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 10,
          gap: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <h2 className="dash-title">Outstanding Invoices</h2>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              fontSize: 13,
              color: "var(--text-muted)",
            }}
          >
            <select
              aria-label="Outstanding Invoices Currency"
              value={currency}
              onChange={(e) => onCurrencyChange(e.target.value as CurrencyCode)}
              style={{
                border: "1px solid transparent",
                background: "transparent",
                color: "var(--text-muted)",
                fontWeight: 600,
                fontSize: 13,
                cursor: "pointer",
                padding: "3px 6px",
                borderRadius: 4,
              }}
            >
              {currencyOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>

        <Link
          to="/reports/$reportId"
          params={{ reportId: "accounts-aging" }}
          style={{
            color: "var(--accent)",
            fontSize: 13,
            fontWeight: 500,
          }}
        >
          View Accounts Aging Report
        </Link>
      </div>

      {/* Card Body */}
      <div className="card" style={{ padding: "22px 24px" }}>
        {loading ? (
          <Loading />
        ) : (
          <div className="dash-split dash-split--outstanding">
            {/* Left Column: Scale Markers + Stacked Aging Bar + Total + Overdue/Outstanding Dots */}
            <div>
              <div className="dash-outstanding-bar">
                <div>
                  {/* Scale markers, derived from the data */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: 12,
                      color: "var(--text-muted)",
                      marginBottom: 6,
                      paddingRight: 8,
                    }}
                  >
                    {scaleConfig.markers.map((m) => (
                      <span key={m.label}>{m.label}</span>
                    ))}
                  </div>

                  {/* Horizontal Stacked Progress Bar */}
                  <div
                    style={{
                      height: 24,
                      background: "var(--border)",
                      borderRadius: 2,
                      display: "flex",
                      overflow: "hidden",
                      border: "1px solid var(--border)",
                    }}
                  >
                    {stats.overdue > 0 && (
                      <div
                        style={{
                          width: `${Math.max(4, overduePct)}%`,
                          background: "var(--red-line)",
                          height: "100%",
                          transition: "width 0.25s ease",
                        }}
                        title={`Overdue: ${money(stats.overdue, currency)}`}
                      />
                    )}
                    {stats.notYetOverdue > 0 && (
                      <div
                        style={{
                          width: `${Math.max(2, currentOutstandingPct)}%`,
                          background: "var(--amber-line)",
                          height: "100%",
                          transition: "width 0.25s ease",
                        }}
                        title={`Outstanding: ${money(stats.notYetOverdue, currency)}`}
                      />
                    )}
                  </div>
                </div>

                {/* Right-aligned Headline Total */}
                <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <Link
                    to="/invoices"
                    search={{ bucket: "outstanding", currency }}
                    className="fig"
                    style={{
                      fontSize: 30,
                      fontWeight: 700,
                      color: "var(--accent)",
                      display: "block",
                      lineHeight: 1.15,
                    }}
                    title={money(stats.total, currency)}
                  >
                    {headlineWhole}
                  </Link>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                    Total Outstanding
                  </div>
                </div>
              </div>

              {/* Bottom Left Legend: Red dot Overdue & Yellow dot Outstanding */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 20,
                  marginTop: 14,
                  fontSize: 13,
                  flexWrap: "wrap",
                }}
              >
                <Link
                  to="/invoices"
                  search={{ bucket: "overdue", currency }}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 7,
                    color: "var(--accent)",
                    fontWeight: 500,
                  }}
                >
                  <span
                    style={{
                      width: 11,
                      height: 11,
                      borderRadius: 3,
                      background: "var(--red-line)",
                      display: "inline-block",
                    }}
                  />
                  <span>Overdue</span>
                  <strong style={{ color: "var(--ui-navy)", fontWeight: 600 }}>
                    {money(stats.overdue, currency)}
                  </strong>
                </Link>

                <Link
                  to="/invoices"
                  search={{ bucket: "outstanding", currency }}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 7,
                    color: "var(--accent)",
                    fontWeight: 500,
                  }}
                >
                  <span
                    style={{
                      width: 11,
                      height: 11,
                      borderRadius: 3,
                      background: "var(--amber-line)",
                      display: "inline-block",
                    }}
                  />
                  <span>Outstanding</span>
                  <strong style={{ color: "var(--ui-navy)", fontWeight: 600 }}>
                    {money(stats.notYetOverdue, currency)}
                  </strong>
                </Link>
              </div>
            </div>

            {/* Right Column: Vertical List of Clickable Aging Buckets */}
            <div className="dash-split-side">
              {stats.buckets.map((b) => (
                <Link
                  key={b.key}
                  to="/invoices"
                  search={{ aging: b.key, currency }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: 13,
                    padding: "2px 0",
                  }}
                >
                  <span style={{ color: "var(--text-muted)" }}>{b.label}</span>
                  <span style={{ color: "var(--accent)", fontWeight: 500 }}>
                    {money(b.amount, currency)}
                  </span>
                </Link>
              ))}
              <div
                style={{
                  marginTop: 4,
                  paddingTop: 6,
                  borderTop: "1px dashed var(--border)",
                  textAlign: "right",
                }}
              >
                <Link
                  to="/reports/$reportId"
                  params={{ reportId: "accounts-aging" }}
                  style={{ fontSize: 12, color: "var(--accent)", fontWeight: 600 }}
                >
                  View Accounts Aging →
                </Link>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/* ============================================================================
   2. Bank Connections Card
   ============================================================================ */

function BankConnectionsCard({
  connections,
  loading,
}: {
  connections: BankConnectionRow[];
  loading: boolean;
}) {
  return (
    <section aria-label="Bank Connections">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 10,
        }}
      >
        <h2 className="dash-title">Bank Connections</h2>
        <Link
          to="/banking"
          style={{
            color: "var(--accent)",
            fontSize: 13,
            fontWeight: 500,
          }}
        >
          Manage Bank Connections
        </Link>
      </div>

      <div className="card">
        {loading ? (
          <Loading />
        ) : connections.length === 0 ? (
          <NoBankConnections />
        ) : (
          connections.map((c, idx) => {
            const badge = statusBadge(c.status);
            return (
              <div
                key={c.sourceId}
                style={{
                  padding: "13px 20px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 16,
                  flexWrap: "wrap",
                  borderTop: idx === 0 ? undefined : "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  <strong style={{ fontSize: 14, color: "var(--ui-navy)" }}>
                    {c.institutionName || "Bank account"}
                  </strong>
                  <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                    · {connectionLabel(c)}
                    {c.currencyCode ? ` · ${c.currencyCode}` : ""}
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    Updated {relativeTime(c.lastSyncedAt)}
                  </span>
                  <span className={badge.className} style={{ fontWeight: 700 }}>
                    {badge.label}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

/* ============================================================================
   3. Profit and Loss Card
   ============================================================================ */

function ProfitAndLossCard({
  currency,
  currencyOptions,
  onCurrencyChange,
  year,
  yearOptions,
  onYearChange,
  method,
  onMethodChange,
  onOpenEditDashboard,
}: {
  currency: CurrencyCode;
  currencyOptions: string[];
  onCurrencyChange: (c: CurrencyCode) => void;
  year: string;
  yearOptions: string[];
  onYearChange: (y: string) => void;
  method: "accrual" | "cash";
  onMethodChange: (m: "accrual" | "cash") => void;
  onOpenEditDashboard: () => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);

  const today = useToday();
  const fiscalStart = useBusinessProfile().fiscalYearStartMonth;
  const plQuery = useProfitLossYear(year, currency, method, fiscalStart);
  const loading = plQuery.isLoading;
  const plData = plQuery.data ?? EMPTY_PL;

  // Y-axis scale computed from the data (nice round number above the largest bar)
  const maxAbs = useMemo(() => {
    const peak = Math.max(
      0,
      ...plData.months.map((m) => Math.max(m.income, m.expenses, Math.abs(m.net))),
    );
    return niceCeil(Math.max(peak, 1));
  }, [plData.months]);

  const halfScale = maxAbs / 2;
  const formatScale = (v: number) => (v === 0 ? "0" : compactNumber(v, defaultLocale()));

  // SVG coordinate system
  const svgW = 580;
  const svgH = 260;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const zeroY = padT + plotH / 2;

  const valToY = (v: number) => {
    const clamped = Math.max(-maxAbs, Math.min(maxAbs, v));
    return zeroY - (clamped / maxAbs) * (plotH / 2);
  };

  const colW = plotW / 12;

  // Draw the Net Profit line up to the last month with activity (or the current month for this year)
  const lastActiveMonthIdx = useMemo(() => {
    let last = -1;
    plData.months.forEach((m, idx) => {
      if (m.income > 0 || m.expenses > 0) last = idx;
    });
    const todayYear = fiscalYearOf(today, fiscalStart);
    const currentMonthIdx =
      String(todayYear) === year ? (Number(today.slice(5, 7)) - fiscalStart + 12) % 12 : 11;
    return Math.max(last, Number(year) > todayYear ? -1 : currentMonthIdx);
  }, [plData.months, year, today, fiscalStart]);

  const linePoints = plData.months.slice(0, lastActiveMonthIdx + 1).map((m, idx) => {
    const cx = padL + idx * colW + colW / 2;
    const cy = valToY(m.net);
    return { cx, cy, m, idx };
  });

  const polylineStr = linePoints.map((p) => `${p.cx},${p.cy}`).join(" ");

  return (
    <section aria-label="Profit and Loss">
      {/* Header Row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 10,
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            position: "relative",
          }}
        >
          <h2 className="dash-title">Profit and Loss</h2>

          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            style={{
              border: 0,
              background: "transparent",
              color: "var(--text-muted)",
              fontSize: 13,
              fontWeight: 500,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "4px 6px",
              borderRadius: 4,
            }}
          >
            <span>
              for {yearRange(year, fiscalStart)} ({currency})
              {method === "cash" ? " · Cash-Based" : ""}
            </span>
            <ChevronDown size={14} />
          </button>

          {pickerOpen && (
            <div
              className="card"
              style={{
                position: "absolute",
                top: "calc(100% + 6px)",
                left: 90,
                zIndex: 40,
                padding: 14,
                minWidth: 290,
                boxShadow: "var(--shadow-pop)",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div className="field">
                <label>Year</label>
                <select
                  className="select"
                  value={year}
                  onChange={(e) => onYearChange(e.target.value)}
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {yearRange(y, fiscalStart, " – ")}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Accounting Method</label>
                <select
                  className="select"
                  value={method}
                  onChange={(e) => onMethodChange(e.target.value as "accrual" | "cash")}
                >
                  <option value="accrual">Accrual (Billed)</option>
                  <option value="cash">Cash (Collected)</option>
                </select>
              </div>
              <div className="field">
                <label>Currency</label>
                <select
                  className="select"
                  value={currency}
                  onChange={(e) => onCurrencyChange(e.target.value as CurrencyCode)}
                >
                  {currencyOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn primary sm"
                  onClick={() => setPickerOpen(false)}
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>

        <Link
          to="/reports/$reportId"
          params={{ reportId: "profit-loss" }}
          style={{
            color: "var(--accent)",
            fontSize: 13,
            fontWeight: 500,
          }}
        >
          View Profit and Loss Report
        </Link>
      </div>

      {/* Card Body: Left 70% SVG Combo Chart + Right 30% Total Profit & Breakdown */}
      <div className="card" style={{ padding: "22px 24px" }}>
        {loading ? (
          <Loading />
        ) : (
          <div className="dash-split dash-split--pl">
            {/* Left (70%): Rich SVG Combo Chart */}
            <div style={{ position: "relative" }}>
              <svg
                viewBox={`0 0 ${svgW} ${svgH}`}
                style={{ width: "100%", height: "auto", display: "block", overflow: "visible" }}
                role="img"
                aria-label={`Profit and Loss chart for ${year} in ${currency}`}
              >
                {/* Horizontal Gridlines & Y-Axis Labels */}
                {[
                  { val: maxAbs, label: formatScale(maxAbs) },
                  { val: halfScale, label: formatScale(halfScale) },
                  { val: 0, label: "0" },
                  { val: -halfScale, label: formatScale(-halfScale) },
                  { val: -maxAbs, label: formatScale(-maxAbs) },
                ].map((g) => {
                  const y = valToY(g.val);
                  return (
                    <g key={g.label}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={svgW - padR}
                        y2={y}
                        stroke={g.val === 0 ? "var(--border-strong)" : "var(--border)"}
                        strokeWidth={g.val === 0 ? 1.3 : 1}
                      />
                      <text
                        x={padL - 10}
                        y={y + 4}
                        textAnchor="end"
                        fontSize="11"
                        fill="var(--text-faint)"
                      >
                        {g.label}
                      </text>
                    </g>
                  );
                })}

                {/* 12 Monthly Columns: Green Income Bars & Red/Coral Expense Bars */}
                {plData.months.map((m, idx) => {
                  const cx = padL + idx * colW + colW / 2;
                  const barW = Math.min(26, colW * 0.62);
                  const incY = valToY(m.income);
                  const incH = Math.max(0, zeroY - incY);
                  const expY = valToY(-m.expenses);
                  const expH = Math.max(0, expY - zeroY);

                  return (
                    <g
                      key={m.label}
                      onMouseEnter={() => setHoveredMonth(idx)}
                      onMouseLeave={() => setHoveredMonth(null)}
                      style={{ cursor: "pointer" }}
                    >
                      {/* Hover highlight column */}
                      <rect
                        x={padL + idx * colW}
                        y={padT}
                        width={colW}
                        height={plotH}
                        fill={hoveredMonth === idx ? "rgb(20 19 17 / 0.04)" : "transparent"}
                      />

                      {/* Green Income Bar */}
                      {m.income > 0 && (
                        <rect
                          x={cx - barW / 2}
                          y={incY}
                          width={barW}
                          height={Math.max(2, incH)}
                          fill="var(--green-soft)"
                          stroke="var(--green-line)"
                          strokeWidth="1"
                          rx="1"
                        />
                      )}

                      {/* Red/Coral Expense Bar (below 0 line) */}
                      {m.expenses > 0 && (
                        <rect
                          x={cx - barW / 2}
                          y={zeroY}
                          width={barW}
                          height={Math.max(2, expH)}
                          fill="var(--red-soft)"
                          stroke="var(--red-line)"
                          strokeWidth="1"
                          rx="1"
                        />
                      )}

                      {/* Month Label */}
                      <text
                        x={cx}
                        y={svgH - 8}
                        textAnchor="middle"
                        fontSize="11"
                        fill="var(--text-faint)"
                      >
                        {m.label}
                      </text>
                    </g>
                  );
                })}

                {/* Net profit line */}
                {linePoints.length > 1 && (
                  <polyline
                    fill="none"
                    stroke="var(--ink)"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    points={polylineStr}
                  />
                )}

                {/* Circular Data Points on Net Profit Line */}
                {linePoints.map((p) => (
                  <circle
                    key={p.m.label}
                    cx={p.cx}
                    cy={p.cy}
                    r={hoveredMonth === p.idx ? 5.5 : 4}
                    fill="var(--sheet)"
                    stroke="var(--ink)"
                    strokeWidth="2"
                    onMouseEnter={() => setHoveredMonth(p.idx)}
                    onMouseLeave={() => setHoveredMonth(null)}
                    style={{ cursor: "pointer" }}
                  />
                ))}
              </svg>

              {/* Interactive Tooltip on Hover */}
              {hoveredMonth !== null && plData.months[hoveredMonth] && (
                <div
                  style={{
                    position: "absolute",
                    top: 10,
                    right: 16,
                    background: "var(--ui-navy)",
                    color: "#fff",
                    padding: "8px 12px",
                    borderRadius: 6,
                    fontSize: 12,
                    boxShadow: "var(--shadow-pop)",
                    pointerEvents: "none",
                  }}
                >
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>
                    {plData.months[hoveredMonth].label} {year}
                  </div>
                  <div style={{ color: "var(--green-line)" }}>
                    Income: {money(plData.months[hoveredMonth].income, currency)}
                  </div>
                  <div style={{ color: "var(--red-soft)" }}>
                    Expenses: {money(plData.months[hoveredMonth].expenses, currency)}
                  </div>
                  <div
                    style={{
                      fontWeight: 700,
                      marginTop: 2,
                      borderTop: "1px solid rgba(255,255,255,0.2)",
                      paddingTop: 2,
                    }}
                  >
                    Net Profit: {money(plData.months[hoveredMonth].net, currency)}
                  </div>
                </div>
              )}
            </div>

            {/* Right (30%): Headline Total Profit + Income / Less Expenses Breakdown */}
            <div
              style={{
                borderLeft: "1px solid var(--border)",
                paddingLeft: 22,
                display: "flex",
                flexDirection: "column",
                gap: 14,
              }}
            >
              <div style={{ textAlign: "right" }}>
                <div
                  className="fig"
                  style={{
                    fontSize: 32,
                    fontWeight: 700,
                    color: "var(--accent)",
                    lineHeight: 1.15,
                  }}
                >
                  {moneyWhole(plData.netProfit, currency)}
                </div>
                <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 2 }}>
                  Total Profit ({method === "cash" ? "Cash" : "Accrual"})
                </div>
              </div>

              {/* Income Green Bar */}
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 13,
                    marginBottom: 5,
                  }}
                >
                  <span style={{ color: "var(--text-muted)", fontWeight: 500 }}>Income</span>
                  <strong style={{ color: "var(--ui-navy)" }}>
                    {money(plData.totalIncome, currency)}
                  </strong>
                </div>
                <div
                  style={{
                    height: 8,
                    background: "var(--border)",
                    borderRadius: 4,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${plData.totalIncome > 0 ? 100 : 0}%`,
                      height: "100%",
                      background: "var(--green)",
                    }}
                  />
                </div>
              </div>

              {/* Less Expenses Red Bar */}
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 13,
                    marginBottom: 5,
                  }}
                >
                  <span style={{ color: "var(--text-muted)", fontWeight: 500 }}>Less Expenses</span>
                  <strong style={{ color: "var(--ui-navy)" }}>
                    {money(plData.totalExpenses, currency)}
                  </strong>
                </div>
                <div
                  style={{
                    height: 8,
                    background: "var(--border)",
                    borderRadius: 4,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${
                        plData.totalIncome > 0
                          ? Math.min(100, (plData.totalExpenses / plData.totalIncome) * 100)
                          : plData.totalExpenses > 0
                            ? 100
                            : 0
                      }%`,
                      height: "100%",
                      background: "var(--red)",
                    }}
                  />
                </div>
              </div>

              <div
                style={{ paddingTop: 6, borderTop: "1px solid var(--border)", textAlign: "right" }}
              >
                <a
                  href="/reports/profit-loss?method=cash"
                  style={{ fontSize: 12.5, color: "var(--accent)", fontWeight: 600 }}
                >
                  View Cash-Based Profit and Loss →
                </a>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Callout Banner (cash-flow toggle) */}
      <div
        style={{
          marginTop: 10,
          fontSize: 12.5,
          color: "var(--text-muted)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div>
          Want to check your cash flow?{" "}
          <button
            type="button"
            onClick={() => onMethodChange(method === "accrual" ? "cash" : "accrual")}
            style={{
              border: 0,
              background: "transparent",
              color: "var(--accent)",
              textDecoration: "underline",
              cursor: "pointer",
              padding: 0,
              fontWeight: 600,
              fontSize: 12.5,
            }}
          >
            Switch this graph to see {method === "accrual" ? "cash-based" : "accrual-based"} Profit
            and Loss.
          </button>
        </div>
      </div>
    </section>
  );
}

/* ============================================================================
   4. Revenue Streams Card
   ============================================================================ */

function RevenueStreamsCard({ currency, year }: { currency: CurrencyCode; year: string }) {
  const fiscalStart = useBusinessProfile().fiscalYearStartMonth;
  const streamsQuery = useRevenueStreams(year, currency, fiscalStart);
  const streams = streamsQuery.data ?? { list: [], total: 0 };

  return (
    <section aria-label="Revenue Streams">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <h2 className="dash-title">Revenue Streams</h2>
          <span style={{ fontSize: 13, color: "var(--text-muted)" }}>
            for {yearRange(year, fiscalStart)} ({currency})
          </span>
        </div>
        <Link
          to="/reports/$reportId"
          params={{ reportId: "invoice-details" }}
          style={{ color: "var(--accent)", fontSize: 13, fontWeight: 500 }}
        >
          View Invoice Details
        </Link>
      </div>

      <div className="card" style={{ padding: "18px 24px" }}>
        {streams.list.length === 0 ? (
          <div
            style={{
              padding: "18px 0",
              textAlign: "center",
              color: "var(--text-muted)",
              fontSize: 13.5,
            }}
          >
            No billed revenue streams recorded for {year} in {currency}.
          </div>
        ) : (
          <BarList rows={streams.list} currency={currency} />
        )}
      </div>
    </section>
  );
}

/* ============================================================================
   5. Spending Card (SVG Donut Chart + Category List)
   ============================================================================ */

function SpendingCard({
  expenses,
  categories,
  loading,
  currency,
  currencyOptions,
  onCurrencyChange,
  period,
  yearOptions,
  onPeriodChange,
}: {
  expenses: ExpenseRow[];
  categories: GenericRow[];
  loading: boolean;
  currency: CurrencyCode;
  currencyOptions: string[];
  onCurrencyChange: (c: CurrencyCode) => void;
  period: string;
  yearOptions: string[];
  onPeriodChange: (p: string) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const fiscalStart = useBusinessProfile().fiscalYearStartMonth;

  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) {
      const name = c.title || (c.rawJson?.category as string) || c.sourceId;
      map.set(c.sourceId, name);
    }
    return map;
  }, [categories]);

  const breakdown = useMemo(() => {
    const rows = expenses.filter((e) => {
      const cur = (e.currency_code || e.currencyCode || defaultCurrency()).toUpperCase();
      return cur === currency && inPeriod(e.date, period, fiscalStart);
    });

    const byCat = new Map<string, number>();
    let totalMinor = 0;
    for (const e of rows) {
      const amt = Number(e.amount ?? 0);
      if (!Number.isFinite(amt) || amt <= 0) continue;
      const catId = e.category_source_id || e.categorySourceId || "";
      const catName =
        e.category_name ||
        categoryNameById.get(catId) ||
        (e.rawJson?.category_name as string) ||
        "Uncategorized";
      // Accumulate in integer minor units (cents) to avoid float drift.
      byCat.set(catName, (byCat.get(catName) ?? 0) + toMinor(amt));
      totalMinor += toMinor(amt);
    }
    const total = fromMinor(totalMinor);

    const list = Array.from(byCat.entries())
      .map(([name, amountMinor]) => ({
        name,
        amount: fromMinor(amountMinor),
        pct: totalMinor > 0 ? (amountMinor / totalMinor) * 100 : 0,
      }))
      .sort((a, b) => b.amount - a.amount);

    const topCategories = list.slice(0, 6);

    return {
      total,
      categories: topCategories,
      count: rows.length,
    };
  }, [expenses, categoryNameById, currency, period, fiscalStart]);

  return (
    <section aria-label="Spending">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 10,
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12, position: "relative" }}>
          <h2 className="dash-title">Spending</h2>
          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            style={{
              border: 0,
              background: "transparent",
              color: "var(--text-muted)",
              fontSize: 13,
              fontWeight: 500,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "4px 6px",
              borderRadius: 4,
            }}
          >
            <span>
              {period === "all"
                ? `for All Time (${currency})`
                : `for ${yearRange(period, fiscalStart)} (${currency})`}
            </span>
            <ChevronDown size={14} />
          </button>

          {pickerOpen && (
            <div
              className="card"
              style={{
                position: "absolute",
                top: "calc(100% + 6px)",
                left: 80,
                zIndex: 40,
                padding: 14,
                minWidth: 260,
                boxShadow: "var(--shadow-pop)",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div className="field">
                <label>Date Range</label>
                <select
                  className="select"
                  value={period}
                  onChange={(e) => onPeriodChange(e.target.value)}
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {yearRange(y, fiscalStart, " – ")}
                    </option>
                  ))}
                  <option value="all">All Time</option>
                </select>
              </div>
              <div className="field">
                <label>Currency</label>
                <select
                  className="select"
                  value={currency}
                  onChange={(e) => onCurrencyChange(e.target.value as CurrencyCode)}
                >
                  {currencyOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn primary sm"
                  onClick={() => setPickerOpen(false)}
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>

        <Link
          to="/reports/$reportId"
          params={{ reportId: "expense-report" }}
          style={{ color: "var(--accent)", fontSize: 13, fontWeight: 500 }}
        >
          View Expense Report
        </Link>
      </div>

      <div className="card" style={{ padding: "22px 24px" }}>
        {loading ? (
          <Loading />
        ) : breakdown.categories.length === 0 ? (
          <div
            style={{
              padding: "36px 20px",
              textAlign: "center",
              color: "var(--text-muted)",
              fontSize: 13.5,
            }}
          >
            <div>No {currency} expenses in this period.</div>
            <div style={{ marginTop: 10, display: "inline-flex", gap: 8 }}>
              {period !== "all" && (
                <button type="button" className="btn sm" onClick={() => onPeriodChange("all")}>
                  Show All Time
                </button>
              )}
              <Link to="/expenses/new" className="btn sm primary">
                <Plus size={14} /> Add an Expense
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="bar-list-head">
              <div>
                <span>Top expense categories ({currency})</span>
                <small>Amounts paid, including sales tax</small>
              </div>
              <strong className="fig">{money(breakdown.total, currency)}</strong>
            </div>
            <BarList rows={breakdown.categories} currency={currency} />
          </>
        )}
      </div>
    </section>
  );
}

/* ============================================================================
   6. Unbilled Time Card (Unbilled Hours & Billable Amount)
   ============================================================================ */

type UnbilledTimeSummary = {
  totalSeconds: number;
  billableAmount: number;
  unratedSeconds: number;
  entriesCount: number;
};

function UnbilledTimeCard({
  currency,
  period,
  yearOptions,
  onPeriodChange,
}: {
  currency: string;
  period: string;
  yearOptions: string[];
  onPeriodChange: (p: string) => void;
}) {
  const fiscalStart = useBusinessProfile().fiscalYearStartMonth;
  // Valued on the server with the shared rate rule (src/shared/time-rates.ts: the project's billing
  // method, then fallbacks), exactly as generate_invoice bills it.
  const unbilledQuery = useQuery({
    queryKey: ["dashboard", "unbilled-time", period, fiscalStart],
    queryFn: () =>
      apiGet<{ unbilledTime: UnbilledTimeSummary }>(
        `/api/dashboard${period && period !== "all" ? `?year=${encodeURIComponent(period)}` : ""}`,
      ).then((r) => r.unbilledTime),
  });
  const unbilledStats = {
    seconds: unbilledQuery.data?.totalSeconds ?? 0,
    unratedSeconds: unbilledQuery.data?.unratedSeconds ?? 0,
    entriesCount: unbilledQuery.data?.entriesCount ?? 0,
    billableAmount: unbilledQuery.data?.billableAmount ?? 0,
  };
  const loading = unbilledQuery.isLoading;

  return (
    <section aria-label="Unbilled Time">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 10,
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <h2 className="dash-title">Unbilled Time</h2>
          <select
            aria-label="Unbilled Time Date Range"
            value={period}
            onChange={(e) => onPeriodChange(e.target.value)}
            style={{
              border: 0,
              background: "transparent",
              color: "var(--text-muted)",
              fontSize: 13,
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                for {yearRange(y, fiscalStart)}
              </option>
            ))}
            <option value="all">for All Time</option>
          </select>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <Link
            to="/time-tracking"
            style={{ color: "var(--accent)", fontSize: 13, fontWeight: 600 }}
          >
            Log Time
          </Link>
          <Link
            to="/invoices/new"
            style={{ color: "var(--accent)", fontSize: 13, fontWeight: 600 }}
          >
            Generate Invoice
          </Link>
        </div>
      </div>

      <div className="card" style={{ padding: "22px 24px" }}>
        {loading ? (
          <Loading />
        ) : (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 20,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 28, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontSize: 12.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Unbilled Hours
                </div>
                <div
                  className="fig"
                  style={{ fontSize: 30, fontWeight: 700, color: "var(--ui-navy)", marginTop: 2 }}
                >
                  {formatDuration(unbilledStats.seconds)}
                </div>
                <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                  {unbilledStats.entriesCount} unbilled billable time entries
                </div>
              </div>

              <div
                style={{
                  borderLeft: "1px solid var(--border)",
                  paddingLeft: 24,
                }}
              >
                <div style={{ fontSize: 12.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Unbilled Billable Amount
                </div>
                <div
                  className="fig"
                  style={{ fontSize: 30, fontWeight: 700, color: "var(--accent)", marginTop: 2 }}
                >
                  {money(unbilledStats.billableAmount, currency)}
                </div>
                <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                  {unbilledStats.unratedSeconds > 0
                    ? `${formatDuration(unbilledStats.unratedSeconds)} has no hourly rate set`
                    : "Ready to convert to invoice"}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Link to="/time-tracking" className="btn">
                <Clock size={15} /> Log Time
              </Link>
              <Link to="/invoices/new" className="btn primary">
                <Plus size={15} /> Generate Invoice
              </Link>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/* ============================================================================
   Computation Helpers
   ============================================================================ */

/** The Outstanding Invoices widget's totals: the shared receivables rule (archived unpaid invoices count). */
function computeOutstandingByCurrency(
  invoices: InvoiceRow[],
  currency: CurrencyCode,
  today: string,
) {
  const summary = summarizeReceivables(invoices, {
    currency,
    asOf: today,
    defaultCurrency: defaultCurrency(),
  });
  return {
    total: summary.total,
    overdue: summary.overdue,
    notYetOverdue: summary.notYetOverdue,
    buckets: AGING_BUCKET_DEFS.map((b) => ({
      key: b.key,
      label: b.label,
      color: b.color,
      amount: summary.aging[b.key],
    })),
  };
}
