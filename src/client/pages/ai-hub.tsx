/**
 * AI Intelligence Hub (`/ai`).
 *
 * Four AI-native accounting workspaces inspired by Digits, Puzzle, Campfire, Ramp, and Mercury:
 *   1. CFO Brief & Live Financial Pulse (grounded executive narrative via Gemini 4 Neon / Helium)
 *   2. Continuous Month-End Close & Exception Inbox (Close Readiness Score + AI Close Audit +
 *      balanced adjusting journal entry proposals + AI overdue collection email drafter)
 *   3. 13-Week Rolling Cash Flow Forecast (SVG combo chart + tabular weekly cash ledger)
 *   4. Quick Capture (natural-language bookkeeping -> editable structured ledger commitment)
 */
import { useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCopy,
  Cpu,
  Mail,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Wand2,
  X,
} from "lucide-react";
import type {
  CapturedProposal,
  CashForecastReport,
  CfoBrief,
  CloseAuditResult,
  CloseReadinessReport,
  CollectionEmailDraft,
} from "../../server/ai/intelligence";
import { useAgentSession } from "../lib/agent";
import type { ModelTier } from "../lib/agent";
import { apiGet, apiSend, errorMessage } from "../lib/api";
import { money } from "../lib/format";
import { usePageTitle } from "../lib/page-title";
import { Loading } from "../components/ui";
import { useToast } from "../components/toast";

type TabId = "brief" | "close" | "forecast" | "capture";

type BriefGetResponse = {
  brief: CfoBrief | null;
  vertex: {
    configured: boolean;
    project: string | null;
    location: string;
    fastModel: string;
    proModel: string;
  };
};

const CAPTURE_EXAMPLES = [
  "Paid AWS $248.50 today for cloud infrastructure hosting",
  "Invoice Acme Corp for 12 hours of advisory at $195/hr due in 30 days",
  "Log 3.5 billable hours today on website architecture review",
  "Record vendor bill from Northwind Supply #NW-4102 for $1,420 due next month",
];

function CashForecastChart({ forecast }: { forecast: CashForecastReport }) {
  const weeks = forecast.weeks;
  if (weeks.length === 0) return null;

  const width = 820;
  const height = 240;
  const padL = 62;
  const padR = 20;
  const padT = 20;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const cashValues = [forecast.startingCash, ...weeks.map((w) => w.endingCash)];
  const flowMax = Math.max(1, ...weeks.map((w) => Math.max(w.totalInflows, w.totalOutflows)));
  const minCash = Math.min(0, ...cashValues);
  const maxCash = Math.max(flowMax, ...cashValues, 100);
  const span = Math.max(1, maxCash - minCash);

  const yOf = (val: number) => padT + ((maxCash - val) / span) * plotH;
  const zeroY = yOf(0);
  const colW = plotW / weeks.length;

  const linePoints = weeks
    .map((w, i) => `${(padL + i * colW + colW / 2).toFixed(1)},${yOf(w.endingCash).toFixed(1)}`)
    .join(" ");

  const ticks = [maxCash, (maxCash + minCash) / 2, minCash];

  return (
    <div className="ai-chart-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="ai-chart-svg"
        role="img"
        aria-label="13-week cash flow forecast chart"
      >
        {ticks.map((t, i) => {
          const y = yOf(t);
          return (
            <g key={i}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke="var(--rule)"
                strokeDasharray="3 3"
              />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="ai-chart-axis">
                {Math.abs(t) >= 1000 ? `${(t / 1000).toFixed(1)}k` : Math.round(t)}
              </text>
            </g>
          );
        })}

        <line x1={padL} x2={width - padR} y1={zeroY} y2={zeroY} stroke="var(--rule-strong)" />

        {weeks.map((w, i) => {
          const cx = padL + i * colW + colW / 2;
          const barW = Math.max(6, Math.min(14, colW * 0.24));
          const inY = yOf(w.totalInflows);
          const inH = Math.max(0, zeroY - inY);
          const outY = yOf(w.totalOutflows);
          const outH = Math.max(0, zeroY - outY);
          return (
            <g key={w.weekIndex}>
              <rect
                x={cx - barW - 1}
                y={inY}
                width={barW}
                height={inH}
                fill="var(--green)"
                opacity={0.78}
                rx={1}
              >
                <title>{`${w.label}: Inflows ${money(w.totalInflows, forecast.currency)}`}</title>
              </rect>
              <rect
                x={cx + 1}
                y={outY}
                width={barW}
                height={outH}
                fill="var(--rubric)"
                opacity={0.68}
                rx={1}
              >
                <title>{`${w.label}: Outflows ${money(w.totalOutflows, forecast.currency)}`}</title>
              </rect>
              {i % 2 === 0 || weeks.length <= 8 ? (
                <text x={cx} y={height - 10} textAnchor="middle" className="ai-chart-axis">
                  {w.label}
                </text>
              ) : null}
            </g>
          );
        })}

        <polyline
          fill="none"
          stroke="var(--ink)"
          strokeWidth={2.2}
          strokeLinejoin="round"
          points={linePoints}
        />
        {weeks.map((w, i) => {
          const cx = padL + i * colW + colW / 2;
          const cy = yOf(w.endingCash);
          return (
            <circle
              key={w.weekIndex}
              cx={cx}
              cy={cy}
              r={3.5}
              fill={w.endingCash < 0 ? "var(--rubric)" : "var(--ink)"}
              stroke="var(--surface)"
              strokeWidth={1.5}
            >
              <title>{`${w.label}: Ending cash ${money(w.endingCash, forecast.currency)}`}</title>
            </circle>
          );
        })}
      </svg>
      <div className="ai-chart-legend">
        <span>
          <i style={{ background: "var(--green)" }} /> Weekly inflows (AR + recurring)
        </span>
        <span>
          <i style={{ background: "var(--rubric)" }} /> Weekly outflows (AP + recurring + operating)
        </span>
        <span>
          <i style={{ background: "var(--ink)" }} /> Projected ending cash
        </span>
      </div>
    </div>
  );
}

export function AiHubPage() {
  usePageTitle("AI Intelligence");
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const agent = useAgentSession();

  const [tab, setTab] = useState<TabId>("brief");
  const [tier, setTier] = useState<ModelTier>("pro");
  const [focus, setFocus] = useState("");
  const [generatingBrief, setGeneratingBrief] = useState(false);
  const [auditingClose, setAuditingClose] = useState(false);
  const [closeAudit, setCloseAudit] = useState<CloseAuditResult | null>(null);
  const [postingJeIdx, setPostingJeIdx] = useState<number | null>(null);

  // Overdue collection email modal state
  const [draftingInvoiceId, setDraftingInvoiceId] = useState<string | null>(null);
  const [emailTone, setEmailTone] = useState<"friendly" | "firm" | "final">("friendly");
  const [emailDraft, setEmailDraft] = useState<CollectionEmailDraft | null>(null);

  // Quick capture state
  const [captureText, setCaptureText] = useState("");
  const [parsingCapture, setParsingCapture] = useState(false);
  const [proposal, setProposal] = useState<CapturedProposal | null>(null);
  const [payloadJson, setPayloadJson] = useState("");
  const [committingCapture, setCommittingCapture] = useState(false);

  const closeQuery = useQuery({
    queryKey: ["ai", "close-readiness"],
    queryFn: () => apiGet<CloseReadinessReport>("/api/ai/close-readiness"),
  });
  const forecastQuery = useQuery({
    queryKey: ["ai", "cash-forecast"],
    queryFn: () => apiGet<CashForecastReport>("/api/ai/cash-forecast?weeks=13"),
  });
  const briefQuery = useQuery({
    queryKey: ["ai", "brief"],
    queryFn: () => apiGet<BriefGetResponse>("/api/ai/brief"),
  });

  const close = closeQuery.data;
  const forecast = forecastQuery.data;
  const brief = briefQuery.data?.brief ?? null;
  const vertex = briefQuery.data?.vertex;
  const currency = close?.currency ?? forecast?.currency ?? "USD";

  const openExceptions = useMemo(
    () => (close?.checks ?? []).filter((c) => c.severity !== "pass"),
    [close],
  );

  const runGenerateBrief = async () => {
    setGeneratingBrief(true);
    try {
      await apiSend<{ brief: CfoBrief }>("/api/ai/brief", "POST", {
        tier,
        focus: focus.trim() || undefined,
      });
      await qc.invalidateQueries({ queryKey: ["ai", "brief"] });
      toast("Executive CFO brief updated", "success");
    } catch (err) {
      toast(errorMessage(err, "Could not generate CFO brief"), "error");
    } finally {
      setGeneratingBrief(false);
    }
  };

  const runCloseAudit = async () => {
    setAuditingClose(true);
    try {
      const res = await apiSend<CloseAuditResult>("/api/ai/close-audit", "POST", { tier });
      setCloseAudit(res);
      toast("AI Close Audit complete", "success");
    } catch (err) {
      toast(errorMessage(err, "Could not run AI Close Audit"), "error");
    } finally {
      setAuditingClose(false);
    }
  };

  const handleDraftCollection = async (
    invoiceSourceId: string,
    tone: "friendly" | "firm" | "final" = emailTone,
  ) => {
    setDraftingInvoiceId(invoiceSourceId);
    try {
      const draft = await apiSend<CollectionEmailDraft>("/api/ai/collection-email", "POST", {
        invoiceSourceId,
        tone,
      });
      setEmailDraft(draft);
    } catch (err) {
      toast(errorMessage(err, "Could not draft collection email"), "error");
    } finally {
      setDraftingInvoiceId(null);
    }
  };

  const handlePostSuggestedJe = async (idx: number) => {
    if (!closeAudit) return;
    const entry = closeAudit.suggestedJournalEntries[idx];
    if (!entry) return;
    setPostingJeIdx(idx);
    try {
      await apiSend("/api/resources/manualJournalEntries", "POST", {
        name: entry.name,
        userEnteredDate: entry.date,
        description: entry.description || entry.rationale,
        currencyCode: currency,
        lines: entry.lines.map((l) => ({
          accountName: l.accountName,
          debit: l.debit.toFixed(2),
          credit: l.credit.toFixed(2),
          description: l.memo,
        })),
      });
      await qc.invalidateQueries();
      toast(`Posted journal entry "${entry.name}"`, "success");
    } catch (err) {
      toast(
        errorMessage(err, "Could not post journal entry — review accounts in Accounting"),
        "error",
      );
    } finally {
      setPostingJeIdx(null);
    }
  };

  const handleParseCapture = async () => {
    if (captureText.trim().length < 3) return;
    setParsingCapture(true);
    setProposal(null);
    try {
      const res = await apiSend<CapturedProposal>("/api/ai/capture", "POST", {
        text: captureText.trim(),
        tier: "fast",
      });
      setProposal(res);
      setPayloadJson(JSON.stringify(res.payload, null, 2));
    } catch (err) {
      toast(errorMessage(err, "Could not parse bookkeeping note"), "error");
    } finally {
      setParsingCapture(false);
    }
  };

  const handleCommitCapture = async () => {
    if (!proposal) return;
    setCommittingCapture(true);
    try {
      const p = JSON.parse(payloadJson) as Record<string, any>;
      if (proposal.kind === "expense") {
        await apiSend("/api/expenses", "POST", {
          vendor: p.vendor || "Vendor",
          amount: String(p.amount ?? "0.00"),
          date: p.date || close?.metrics.today || new Date().toISOString().slice(0, 10),
          currencyCode: p.currencyCode || currency,
          ...(p.categorySourceId ? { categorySourceId: p.categorySourceId } : {}),
          notes: p.notes || "",
        });
        toast("Expense created from Quick Capture", "success");
        await qc.invalidateQueries();
        void navigate({ to: "/expenses" });
      } else if (proposal.kind === "client") {
        await apiSend("/api/resources/clients", "POST", p);
        toast("Client created", "success");
        await qc.invalidateQueries();
        void navigate({ to: "/clients" });
      } else if (proposal.kind === "invoice" || proposal.kind === "estimate") {
        const endpoint =
          proposal.kind === "invoice" ? "/api/resources/invoices" : "/api/resources/estimates";
        let clientSourceId = p.clientSourceId as string | undefined;
        if (!clientSourceId && p.clientName) {
          const created = await apiSend<{ sourceId?: string; data?: { sourceId?: string } }>(
            "/api/resources/clients",
            "POST",
            { organization: p.clientName, currencyCode: p.currencyCode || currency },
          );
          clientSourceId = created.sourceId ?? created.data?.sourceId;
        }
        const lines = Array.isArray(p.lines)
          ? p.lines.map((l: Record<string, any>) => ({
              name: l.name || "Service",
              description: l.description || "",
              quantity: String(l.quantity ?? 1),
              unitCostAmount: String(l.unitCost ?? l.unitCostAmount ?? "0.00"),
            }))
          : [];
        await apiSend(endpoint, "POST", {
          clientSourceId,
          createDate: p.createDate || close?.metrics.today,
          ...(proposal.kind === "invoice" && p.dueDate ? { dueDate: p.dueDate } : {}),
          currencyCode: p.currencyCode || currency,
          notes: p.notes || "",
          status: "draft",
          lines,
        });
        toast(`Draft ${proposal.kind} created`, "success");
        await qc.invalidateQueries();
        void navigate({ to: proposal.kind === "invoice" ? "/invoices" : "/estimates" });
      } else if (proposal.kind === "time_entry") {
        const hours = Number(p.durationHours ?? 1) || 1;
        const date = p.date || close?.metrics.today || new Date().toISOString().slice(0, 10);
        await apiSend("/api/resources/timeEntries", "POST", {
          startedAt: `${date}T09:00:00Z`,
          duration: Math.round(hours * 3600),
          ...(p.clientSourceId ? { clientSourceId: p.clientSourceId } : {}),
          ...(p.projectSourceId ? { projectSourceId: p.projectSourceId } : {}),
          billable: p.billable !== false,
          note: p.note || "",
        });
        toast("Time entry logged", "success");
        await qc.invalidateQueries();
        void navigate({ to: "/time-tracking" });
      } else if (proposal.kind === "bill") {
        let vendorSourceId = p.vendorSourceId as string | undefined;
        if (!vendorSourceId && p.vendorName) {
          const v = await apiSend<{ sourceId?: string; data?: { sourceId?: string } }>(
            "/api/resources/billVendors",
            "POST",
            { name: p.vendorName },
          );
          vendorSourceId = v.sourceId ?? v.data?.sourceId;
        }
        await apiSend("/api/resources/bills", "POST", {
          vendorSourceId,
          billNumber: p.billNumber || "",
          issueDate: p.issueDate || close?.metrics.today,
          dueDate: p.dueDate || p.issueDate || close?.metrics.today,
          amount: String(p.amount ?? "0.00"),
          currencyCode: p.currencyCode || currency,
          notes: p.notes || "",
        });
        toast("Vendor bill created", "success");
        await qc.invalidateQueries();
        void navigate({ to: "/bills" });
      } else if (proposal.kind === "journal_entry") {
        await apiSend("/api/resources/manualJournalEntries", "POST", {
          name: p.name || "Journal Entry",
          userEnteredDate: p.date || close?.metrics.today,
          description: p.description || "",
          currencyCode: p.currencyCode || currency,
          lines: (Array.isArray(p.lines) ? p.lines : []).map((l: Record<string, any>) => ({
            ...(l.accountSourceId ? { accountSourceId: l.accountSourceId } : {}),
            accountName: l.accountName,
            debit: Number(l.debit ?? 0).toFixed(2),
            credit: Number(l.credit ?? 0).toFixed(2),
            description: l.description || "",
          })),
        });
        toast("Balanced journal entry posted", "success");
        await qc.invalidateQueries();
        void navigate({ to: "/journal-entries" });
      }
      setProposal(null);
      setCaptureText("");
    } catch (err) {
      toast(errorMessage(err, "Could not commit proposed entry"), "error");
    } finally {
      setCommittingCapture(false);
    }
  };

  if (closeQuery.isLoading && !close) return <Loading />;

  return (
    <div className="ai-hub">
      <div className="page-head">
        <div>
          <div className="ai-hub-kicker">
            <Cpu size={13} /> GOOGLE CLOUD VERTEX AI · {vertex?.fastModel ?? "gemini-helium"} &amp;{" "}
            {vertex?.proModel ?? "gemini-4-neon"}
          </div>
          <h1>AI Financial Intelligence</h1>
          <p>
            Continuous month-end close, executive CFO briefing, 13-week cash runway, and
            natural-language ledger capture.
          </p>
        </div>
        <div className="actions">
          {agent ? (
            <button
              type="button"
              className="btn ai-obsidian-btn"
              onClick={() => agent.setOpen(true)}
            >
              <Sparkles size={15} /> Open Ledger AI <kbd className="ai-kbd-dark">⌘J</kbd>
            </button>
          ) : null}
          <Link to="/settings/ai" className="btn btn-secondary">
            AI Settings
          </Link>
        </div>
      </div>

      {vertex && !vertex.configured ? (
        <div className="notice warn mb" role="status">
          <strong>Google Cloud Vertex AI credentials not detected yet.</strong> Deterministic books
          health and 13-week cash projections still run live below; mount{" "}
          <code>/secrets/gcp-sa.json</code> (or configure Vertex AI in Settings → AI) to enable
          Gemini 4 Helium &amp; Neon analysis.
        </div>
      ) : null}

      {/* Top Executive Ledger Strip */}
      {close ? (
        <div className="ai-kpi-strip">
          <div className="ai-kpi-card">
            <span className="ai-kpi-label">Close Readiness</span>
            <div className="ai-kpi-value-row">
              <strong
                className={`ai-kpi-value ${close.score >= 85 ? "is-good" : close.score >= 60 ? "is-warn" : "is-bad"}`}
              >
                {close.score}
                <small>/100</small>
              </strong>
              <span
                className={`badge ${close.score >= 85 ? "green" : close.score >= 60 ? "amber" : "red"}`}
              >
                {close.grade}
              </span>
            </div>
            <span className="ai-kpi-sub">
              {openExceptions.length} exception{openExceptions.length === 1 ? "" : "s"} to review
            </span>
          </div>

          <div className="ai-kpi-card">
            <span className="ai-kpi-label">Cash on Hand</span>
            <strong className="ai-kpi-value">{money(close.metrics.cashOnHand, currency)}</strong>
            <span className="ai-kpi-sub">
              {close.metrics.runwayMonths !== null
                ? `~${close.metrics.runwayMonths} mo runway`
                : close.metrics.monthlyNetCashFlow >= 0
                  ? "Cash-flow positive (90d)"
                  : "Connect bank for live balance"}
            </span>
          </div>

          <div className="ai-kpi-card">
            <span className="ai-kpi-label">YTD Net Profit</span>
            <strong className={`ai-kpi-value ${close.metrics.ytdNetProfit < 0 ? "is-bad" : ""}`}>
              {money(close.metrics.ytdNetProfit, currency)}
            </strong>
            <span className="ai-kpi-sub">
              {close.metrics.profitMarginPct !== null
                ? `${close.metrics.profitMarginPct}% margin on ${money(close.metrics.ytdRevenue, currency)}`
                : `${money(close.metrics.ytdRevenue, currency)} revenue`}
            </span>
          </div>

          <div className="ai-kpi-card">
            <span className="ai-kpi-label">Open Receivables</span>
            <strong className="ai-kpi-value">
              {money(close.metrics.accountsReceivable, currency)}
            </strong>
            <span className={`ai-kpi-sub ${close.metrics.overdueReceivable > 0 ? "is-bad" : ""}`}>
              {close.metrics.overdueReceivable > 0
                ? `${money(close.metrics.overdueReceivable, currency)} overdue`
                : "All receivables current"}
            </span>
          </div>

          <div className="ai-kpi-card">
            <span className="ai-kpi-label">13-Week Projection</span>
            <strong className="ai-kpi-value">
              {forecast ? money(forecast.endingCash13w, currency) : "—"}
            </strong>
            <span className="ai-kpi-sub">
              {forecast
                ? `Low: ${money(forecast.lowestCashBalance, currency)} (${forecast.lowestCashWeekLabel})`
                : ""}
            </span>
          </div>
        </div>
      ) : null}

      {/* Section Tabs */}
      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "brief"}
          className={`tab ${tab === "brief" ? "active" : ""}`}
          onClick={() => setTab("brief")}
        >
          CFO Brief
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "close"}
          className={`tab ${tab === "close" ? "active" : ""}`}
          onClick={() => setTab("close")}
        >
          Month-End Close {openExceptions.length > 0 ? `(${openExceptions.length})` : ""}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "forecast"}
          className={`tab ${tab === "forecast" ? "active" : ""}`}
          onClick={() => setTab("forecast")}
        >
          13-Week Cash Forecast
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "capture"}
          className={`tab ${tab === "capture" ? "active" : ""}`}
          onClick={() => setTab("capture")}
        >
          Quick Capture
        </button>
      </div>

      {/* TAB 1: CFO BRIEF */}
      {tab === "brief" ? (
        <div className="ai-panel-stack">
          <section className="card pad">
            <div className="ai-section-bar">
              <div>
                <h2 className="ai-section-title">Executive CFO Brief</h2>
                <p className="muted" style={{ marginTop: 4 }}>
                  Grounded strictly in your live P&amp;L, Balance Sheet, AR/AP aging, and 13-week
                  cash schedule.
                </p>
              </div>
              <div className="ai-controls-row">
                <select
                  className="select"
                  value={tier}
                  onChange={(e) => setTier(e.target.value as ModelTier)}
                  aria-label="Gemini model tier"
                >
                  <option value="pro">Gemini 4 Neon (Deep)</option>
                  <option value="fast">Gemini 4 Helium (Fast)</option>
                </select>
                <button
                  type="button"
                  className="btn primary"
                  onClick={runGenerateBrief}
                  disabled={generatingBrief || vertex?.configured === false}
                >
                  <RefreshCw size={14} className={generatingBrief ? "spin" : ""} />
                  {generatingBrief ? "Synthesizing…" : brief ? "Refresh Brief" : "Generate Brief"}
                </button>
              </div>
            </div>

            <div className="ai-focus-row">
              <input
                className="input"
                placeholder="Optional focus (e.g. 'quarterly tax reserve', 'software burn', 'Q4 collections')…"
                value={focus}
                onChange={(e) => setFocus(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !generatingBrief && vertex?.configured !== false) {
                    void runGenerateBrief();
                  }
                }}
              />
            </div>

            {brief ? (
              <div className="ai-brief-body">
                <div className="ai-brief-meta">
                  <span>{brief.model}</span>
                  <span>·</span>
                  <span>Generated {new Date(brief.generatedAt).toLocaleString()}</span>
                </div>
                <h3 className="ai-brief-headline">{brief.headline}</h3>
                <div className="ai-brief-prose">
                  {brief.executiveSummary.split(/\n{2,}/).map((para, i) => (
                    <p key={i}>{para}</p>
                  ))}
                </div>

                {brief.highlights.length > 0 ? (
                  <div className="ai-highlights-grid">
                    {brief.highlights.map((h, i) => (
                      <div key={i} className={`ai-highlight-card is-${h.kind}`}>
                        <div className="ai-highlight-top">
                          <span className="ai-highlight-kind">{h.kind}</span>
                          {h.metric ? (
                            <strong className="ai-highlight-metric">{h.metric}</strong>
                          ) : null}
                        </div>
                        <div className="ai-highlight-title">{h.title}</div>
                        <p className="ai-highlight-detail">{h.detail}</p>
                      </div>
                    ))}
                  </div>
                ) : null}

                {brief.recommendedActions.length > 0 ? (
                  <div className="ai-actions-box">
                    <h4>Recommended Next Actions</h4>
                    <div className="ai-actions-list">
                      {brief.recommendedActions.map((a, i) => (
                        <Link key={i} to={a.href} className="ai-action-row">
                          <span
                            className={`badge ${a.priority === "high" ? "red" : a.priority === "medium" ? "amber" : "gray"}`}
                          >
                            {a.priority}
                          </span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="cell-main">{a.title}</div>
                            <div className="cell-sub">{a.rationale}</div>
                          </div>
                          <ArrowRight size={15} className="muted" />
                        </Link>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="ai-brief-empty">
                <Sparkles size={22} />
                <div>
                  <strong>No CFO brief generated yet.</strong>
                  <p className="muted">
                    Click &ldquo;Generate Brief&rdquo; to have Gemini 4 Neon synthesize your current
                    books into an executive summary with concrete action priorities.
                  </p>
                </div>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* TAB 2: CONTINUOUS MONTH-END CLOSE */}
      {tab === "close" && close ? (
        <div className="ai-panel-stack">
          <section className="card">
            <div className="card-head">
              <div>
                <h2>Continuous Close Checklist &amp; Exception Inbox</h2>
                <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                  Live ledger integrity audit through {close.metrics.today} · Score {close.score}
                  /100
                </div>
              </div>
              <div className="actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={runCloseAudit}
                  disabled={auditingClose || vertex?.configured === false}
                >
                  <ShieldCheck size={15} />
                  {auditingClose ? "Auditing…" : "Run AI Close Audit (Neon)"}
                </button>
              </div>
            </div>

            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Check</th>
                    <th>Findings</th>
                    <th className="num">Count</th>
                    <th className="num">Exposure</th>
                    <th className="num">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {close.checks.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <span
                          className={`badge ${c.severity === "pass" ? "green" : c.severity === "warn" ? "amber" : "red"}`}
                        >
                          {c.severity === "pass"
                            ? "Clean"
                            : c.severity === "warn"
                              ? "Watch"
                              : "Action"}
                        </span>
                      </td>
                      <td>
                        <span className="cell-main">{c.title}</span>
                      </td>
                      <td className="muted">{c.summary}</td>
                      <td className="num">{c.count > 0 ? c.count : "—"}</td>
                      <td className="num">{c.amount ?? "—"}</td>
                      <td className="num">
                        <Link to={c.href} className="btn sm btn-secondary">
                          {c.actionLabel}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* AI Close Audit Output + Proposed Adjusting Journal Entries */}
          {closeAudit ? (
            <section className="card pad">
              <div className="ai-section-bar">
                <div>
                  <h2 className="ai-section-title">AI Controller Close Plan</h2>
                  <p className="muted" style={{ marginTop: 4 }}>
                    {closeAudit.model} · Status:{" "}
                    <strong>{closeAudit.closeStatus.replace("_", " ")}</strong>
                  </p>
                </div>
              </div>
              <p style={{ margin: "12px 0 18px", lineHeight: 1.6 }}>{closeAudit.summary}</p>

              {closeAudit.steps.length > 0 ? (
                <div className="ai-actions-list mb">
                  {closeAudit.steps.map((s) => (
                    <Link key={s.priority} to={s.href} className="ai-action-row">
                      <span className="badge blue">#{s.priority}</span>
                      <div style={{ flex: 1 }}>
                        <div className="cell-main">
                          {s.title}{" "}
                          {s.estimatedImpact ? (
                            <span className="muted" style={{ fontFamily: "var(--mono)" }}>
                              ({s.estimatedImpact})
                            </span>
                          ) : null}
                        </div>
                        <div className="cell-sub">{s.detail}</div>
                      </div>
                      <ArrowRight size={15} className="muted" />
                    </Link>
                  ))}
                </div>
              ) : null}

              {closeAudit.suggestedJournalEntries.length > 0 ? (
                <div>
                  <h3 style={{ margin: "16px 0 10px", fontSize: 16 }}>
                    Proposed Balanced Adjusting Journal Entries
                  </h3>
                  <div className="ai-panel-stack">
                    {closeAudit.suggestedJournalEntries.map((je, idx) => (
                      <div key={idx} className="ai-je-card">
                        <div className="ai-section-bar" style={{ marginBottom: 10 }}>
                          <div>
                            <strong>{je.name}</strong>{" "}
                            <span
                              className="muted"
                              style={{ fontFamily: "var(--mono)", fontSize: 12 }}
                            >
                              {je.date}
                            </span>
                            <div className="cell-sub">{je.rationale}</div>
                          </div>
                          <button
                            type="button"
                            className="btn sm primary"
                            disabled={postingJeIdx === idx}
                            onClick={() => handlePostSuggestedJe(idx)}
                          >
                            {postingJeIdx === idx ? "Posting…" : "Post Journal Entry"}
                          </button>
                        </div>
                        <table className="tbl">
                          <thead>
                            <tr>
                              <th>Account</th>
                              <th>Memo</th>
                              <th className="num">Debit</th>
                              <th className="num">Credit</th>
                            </tr>
                          </thead>
                          <tbody>
                            {je.lines.map((l, li) => (
                              <tr key={li}>
                                <td>{l.accountName}</td>
                                <td className="muted">{l.memo}</td>
                                <td className="num">
                                  {l.debit > 0 ? money(l.debit, currency) : "—"}
                                </td>
                                <td className="num">
                                  {l.credit > 0 ? money(l.credit, currency) : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {/* Overdue Receivables Follow-Up Table */}
          {close.topOverdueInvoices.length > 0 ? (
            <section className="card">
              <div className="card-head">
                <h2>Overdue Receivables — AI Follow-Up</h2>
                <div className="actions">
                  <select
                    className="select"
                    value={emailTone}
                    onChange={(e) => setEmailTone(e.target.value as "friendly" | "firm" | "final")}
                    aria-label="Reminder tone"
                  >
                    <option value="friendly">Friendly tone</option>
                    <option value="firm">Firm tone</option>
                    <option value="final">Final notice</option>
                  </select>
                </div>
              </div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Invoice</th>
                      <th>Client</th>
                      <th>Due Date</th>
                      <th className="num">Days Overdue</th>
                      <th className="num">Balance Due</th>
                      <th className="num">AI Draft</th>
                    </tr>
                  </thead>
                  <tbody>
                    {close.topOverdueInvoices.map((inv) => (
                      <tr key={inv.sourceId}>
                        <td>
                          <Link
                            to="/invoices/$invoiceId"
                            params={{ invoiceId: inv.sourceId }}
                            className="cell-main"
                          >
                            #{inv.invoiceNumber}
                          </Link>
                        </td>
                        <td>{inv.clientName}</td>
                        <td style={{ fontFamily: "var(--mono)" }}>{inv.dueDate}</td>
                        <td className="num">
                          <span className="badge red">{inv.daysOverdue}d</span>
                        </td>
                        <td className="num">{money(inv.outstanding, inv.currency)}</td>
                        <td className="num">
                          <button
                            type="button"
                            className="btn sm"
                            disabled={
                              draftingInvoiceId === inv.sourceId || vertex?.configured === false
                            }
                            onClick={() => handleDraftCollection(inv.sourceId)}
                          >
                            <Mail size={13} />
                            {draftingInvoiceId === inv.sourceId ? "Drafting…" : "Draft Email"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* TAB 3: 13-WEEK CASH FLOW FORECAST */}
      {tab === "forecast" && forecast ? (
        <div className="ai-panel-stack">
          <section className="card pad">
            <div className="ai-section-bar">
              <div>
                <h2 className="ai-section-title">13-Week Rolling Cash Flow Forecast</h2>
                <p className="muted" style={{ marginTop: 4 }}>
                  Built from live cash accounts, open AR invoices, recurring billing, open AP bills,
                  recurring expenses, and trailing 90-day operating spend (
                  {money(forecast.avgWeeklyOperatingSpend, currency)}/wk).
                </p>
              </div>
              {agent ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() =>
                    agent.ask(
                      "Analyze our 13-week cash flow forecast, highlight any cash trough weeks, and recommend which invoices to collect first.",
                      { openDrawer: true, tier: "pro" },
                    )
                  }
                >
                  <Sparkles size={14} /> Stress-Test in Copilot
                </button>
              ) : null}
            </div>

            <CashForecastChart forecast={forecast} />
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Weekly Cash Schedule ({forecast.currency})</h2>
              <div className="actions muted" style={{ fontFamily: "var(--mono)", fontSize: 12 }}>
                Starting cash: {money(forecast.startingCash, currency)} · Ending:{" "}
                {money(forecast.endingCash13w, currency)}
              </div>
            </div>
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Week Of</th>
                    <th className="num">AR Due</th>
                    <th className="num">Recurring In</th>
                    <th className="num">Bills Due</th>
                    <th className="num">Recurring Out</th>
                    <th className="num">Est. Operating</th>
                    <th className="num">Net Flow</th>
                    <th className="num">Ending Cash</th>
                  </tr>
                </thead>
                <tbody>
                  {forecast.weeks.map((w) => (
                    <tr key={w.weekIndex}>
                      <td>
                        <span className="cell-main">{w.label}</span>
                        {w.highlights.length > 0 ? (
                          <span className="cell-sub">{w.highlights.join(" · ")}</span>
                        ) : null}
                      </td>
                      <td className="num">
                        {w.scheduledInflows > 0 ? money(w.scheduledInflows, currency) : "—"}
                      </td>
                      <td className="num">
                        {w.recurringInflows > 0 ? money(w.recurringInflows, currency) : "—"}
                      </td>
                      <td className="num">
                        {w.scheduledOutflows > 0 ? money(w.scheduledOutflows, currency) : "—"}
                      </td>
                      <td className="num">
                        {w.recurringOutflows > 0 ? money(w.recurringOutflows, currency) : "—"}
                      </td>
                      <td className="num muted">{money(w.estimatedOperatingSpend, currency)}</td>
                      <td
                        className="num"
                        style={{
                          color: w.netCashFlow < 0 ? "var(--red)" : "var(--green)",
                          fontWeight: 600,
                        }}
                      >
                        {w.netCashFlow >= 0 ? "+" : ""}
                        {money(w.netCashFlow, currency)}
                      </td>
                      <td
                        className="num"
                        style={{
                          fontWeight: 700,
                          color: w.endingCash < 0 ? "var(--red)" : undefined,
                        }}
                      >
                        {money(w.endingCash, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {/* TAB 4: QUICK NATURAL-LANGUAGE CAPTURE */}
      {tab === "capture" ? (
        <div className="ai-panel-stack">
          <section className="card pad">
            <h2 className="ai-section-title">Quick Ledger Capture</h2>
            <p className="muted" style={{ marginTop: 4, marginBottom: 14 }}>
              Type or paste any plain-English bookkeeping note, email snippet, or transaction line.
              Gemini 4 Helium matches your clients, categories, vendors, and accounts into a
              structured entry for one-click approval.
            </p>

            <textarea
              className="textarea"
              rows={4}
              placeholder="e.g. Paid Figma $45 today on corporate card for product design licenses…"
              value={captureText}
              onChange={(e) => setCaptureText(e.target.value)}
            />

            <div className="ai-example-chips">
              {CAPTURE_EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="ai-chip"
                  onClick={() => setCaptureText(ex)}
                >
                  {ex}
                </button>
              ))}
            </div>

            <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
              <button
                type="button"
                className="btn primary"
                disabled={
                  parsingCapture || captureText.trim().length < 3 || vertex?.configured === false
                }
                onClick={handleParseCapture}
              >
                <Wand2 size={15} />
                {parsingCapture ? "Parsing with Gemini 4 Helium…" : "Parse into Ledger Entry"}
              </button>
              {proposal ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setProposal(null)}
                >
                  Clear
                </button>
              ) : null}
            </div>
          </section>

          {proposal ? (
            <section className="card pad">
              <div className="ai-section-bar" style={{ marginBottom: 12 }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className="badge blue">{proposal.kind.replace("_", " ")}</span>
                    <span className="badge green">
                      {Math.round(proposal.confidence * 100)}% confidence
                    </span>
                    <span className="muted" style={{ fontFamily: "var(--mono)", fontSize: 12 }}>
                      {proposal.model}
                    </span>
                  </div>
                  <h3 style={{ marginTop: 8 }}>{proposal.summary}</h3>
                </div>
                <button
                  type="button"
                  className="btn primary"
                  disabled={committingCapture}
                  onClick={handleCommitCapture}
                >
                  <CheckCircle2 size={15} />
                  {committingCapture ? "Saving…" : "Commit to Ledger"}
                </button>
              </div>

              {proposal.warnings.length > 0 ? (
                <div className="notice warn mb">
                  <strong>Review before saving:</strong>
                  <ul style={{ margin: "6px 0 0 18px", listStyle: "disc" }}>
                    {proposal.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <label className="field">
                <span>Structured Payload (editable JSON)</span>
                <textarea
                  className="textarea code"
                  rows={10}
                  value={payloadJson}
                  onChange={(e) => setPayloadJson(e.target.value)}
                />
              </label>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* Collection Email Draft Modal */}
      {emailDraft ? (
        <div className="modal-overlay" onClick={() => setEmailDraft(null)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="collection-email-title"
            style={{ width: 620 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <h3 id="collection-email-title">
                  Payment Reminder — Invoice #{emailDraft.invoiceNumber}
                </h3>
                <div className="muted" style={{ fontSize: 12 }}>
                  {emailDraft.clientName}
                  {emailDraft.toEmail ? ` · ${emailDraft.toEmail}` : ""} · {emailDraft.tone} tone
                </div>
              </div>
              <button
                type="button"
                className="btn ghost sm"
                style={{ marginLeft: "auto" }}
                onClick={() => setEmailDraft(null)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div className="field">
                <label>Subject</label>
                <input
                  className="input"
                  value={emailDraft.subject}
                  onChange={(e) => setEmailDraft({ ...emailDraft, subject: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Message Body</label>
                <textarea
                  className="textarea"
                  rows={9}
                  value={emailDraft.body}
                  onChange={(e) => setEmailDraft({ ...emailDraft, body: e.target.value })}
                />
              </div>
            </div>
            <div className="modal-foot">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={async () => {
                  await navigator.clipboard.writeText(
                    `Subject: ${emailDraft.subject}\n\n${emailDraft.body}`,
                  );
                  toast("Reminder copied to clipboard", "success");
                }}
              >
                <ClipboardCopy size={14} /> Copy Email
              </button>
              <Link
                to="/invoices/$invoiceId"
                params={{ invoiceId: emailDraft.invoiceSourceId }}
                className="btn primary"
                onClick={() => setEmailDraft(null)}
              >
                Open Invoice
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
