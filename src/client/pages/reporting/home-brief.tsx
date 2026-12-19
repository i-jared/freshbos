/**
 * The top of the dashboard: a briefing written from the ledger, a place to ask about it, what
 * needs attention, and where cash is heading. The widgets below it are the supporting figures.
 */
import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { CashForecastReport, CloseReadinessReport } from "../../../server/ai/intelligence";
import { AskComposer } from "../../components/AskComposer";
import { useAgentSession } from "../../lib/agent";
import { useBusinessProfile } from "../../lib/business";
import { defaultLocale, money } from "../../lib/format";
import { briefingQuestions, composeBriefing, greeting } from "./briefing";
import type { BriefingInput } from "./briefing";
import { moneyWhole } from "./dashboard-utils";

function briefingInput(close: CloseReadinessReport): BriefingInput {
  const top = close.topOverdueInvoices[0];
  return {
    metrics: close.metrics,
    openChecks: close.checks.filter((c) => c.severity !== "pass").length,
    mostOverdue: top ? { clientName: top.clientName, daysOverdue: top.daysOverdue } : null,
  };
}

/** Today's date and hour in the business timezone ("Friday, December 18"; 0-23). */
function useNow(): { dateLabel: string; hour: number } {
  const { timezone } = useBusinessProfile();
  return useMemo(() => {
    const now = new Date();
    const zone = timezone || undefined;
    try {
      const dateLabel = new Intl.DateTimeFormat(defaultLocale(), {
        weekday: "long",
        month: "long",
        day: "numeric",
        timeZone: zone,
      }).format(now);
      const hour = Number(
        new Intl.DateTimeFormat("en-US", {
          hour: "numeric",
          hourCycle: "h23",
          timeZone: zone,
        }).format(now),
      );
      return { dateLabel, hour: Number.isFinite(hour) ? hour : now.getHours() };
    } catch {
      return { dateLabel: now.toDateString(), hour: now.getHours() };
    }
  }, [timezone]);
}

export function HomeBrief({
  close,
  firstName,
  actions,
}: {
  /** The books summary; absent while it loads or when this member can't see it. */
  close: CloseReadinessReport | undefined;
  firstName: string;
  /** Page actions, shown on the date line. */
  actions: ReactNode;
}) {
  const { dateLabel, hour } = useNow();

  const input = close ? briefingInput(close) : null;
  const brief = input
    ? composeBriefing(input, (n) => moneyWhole(n, close!.currency, defaultLocale()))
    : null;
  const questions = input
    ? briefingQuestions(input)
    : [
        "How are we doing this month?",
        "Which invoices are overdue?",
        "How does cash look for the next 13 weeks?",
      ];

  return (
    <header>
      <div className="brief-bar">
        <span>{dateLabel}</span>
        <div className="brief-bar-actions">{actions}</div>
      </div>

      <h1 className="brief-headline">
        {brief ? brief.headline : `${greeting(hour)}${firstName ? `, ${firstName}` : ""}.`}
      </h1>
      {brief && brief.lede.length > 0 ? <p className="brief-lede">{brief.lede.join(" ")}</p> : null}

      <AskComposer suggestions={questions} />
    </header>
  );
}

const MAX_ATTENTION_ITEMS = 5;

export function AttentionList({ close }: { close: CloseReadinessReport }) {
  const agent = useAgentSession();
  const open = useMemo(
    () =>
      close.checks
        .filter((c) => c.severity !== "pass")
        .sort((a, b) => Number(b.severity === "action") - Number(a.severity === "action")),
    [close.checks],
  );
  const shown = open.slice(0, MAX_ATTENTION_ITEMS);

  return (
    <section aria-labelledby="attention-title">
      <div className="home-block-head">
        <h2 id="attention-title">Needs attention</h2>
        <Link to="/ai" hash="close">
          {open.length > shown.length ? `All ${open.length} in Intelligence` : "Close checklist"}
        </Link>
      </div>
      {shown.length === 0 ? (
        <p className="attention-clear">
          Nothing is waiting on you. Every close check passes, so the books are ready to lock for
          the period.
        </p>
      ) : (
        <ul className="attention-list">
          {shown.map((c) => (
            <li key={c.id} className={`attention-item is-${c.severity}`}>
              <span className="attention-mark" aria-hidden="true" />
              <div>
                <Link to={c.href} className="attention-title">
                  {c.title}
                </Link>
                <p className="attention-summary">{c.summary}</p>
              </div>
              <span className="attention-amount">{c.amount ?? ""}</span>
              <div className="attention-actions">
                <Link to={c.href}>{c.actionLabel}</Link>
                {agent ? (
                  <button
                    type="button"
                    onClick={() =>
                      agent.ask(
                        `Help me resolve this before the books close: ${c.title}. ${c.summary}`,
                      )
                    }
                  >
                    Ask the ledger
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const CHART_W = 440;
const CHART_H = 150;
const PAD = { top: 12, right: 6, bottom: 24, left: 6 };

export function CashOutlook({ forecast }: { forecast: CashForecastReport }) {
  const [hover, setHover] = useState<number | null>(null);
  const currency = forecast.currency;

  // Week 0 is today's balance; each later point is that week's projected ending cash.
  const points = useMemo(
    () => [
      { label: "Today", value: forecast.startingCash },
      ...forecast.weeks.map((w) => ({ label: `Week of ${w.label}`, value: w.endingCash })),
    ],
    [forecast],
  );

  const values = points.map((p) => p.value);
  // Cash is read against zero, so the baseline is always in view.
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const plotW = CHART_W - PAD.left - PAD.right;
  const plotH = CHART_H - PAD.top - PAD.bottom;
  const xOf = (i: number) => PAD.left + (points.length > 1 ? (i / (points.length - 1)) * plotW : 0);
  const yOf = (v: number) => PAD.top + ((max - v) / span) * plotH;
  const path = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(p.value).toFixed(1)}`)
    .join(" ");
  const areaPath = `${path} L${xOf(points.length - 1).toFixed(1)},${yOf(0).toFixed(1)} L${xOf(0).toFixed(1)},${yOf(0).toFixed(1)} Z`;
  const lowIdx = values.indexOf(Math.min(...values));
  const last = points.length - 1;
  const change = forecast.endingCash13w - forecast.startingCash;
  const active = hover !== null ? points[hover] : null;

  const onMove = (clientX: number, rect: DOMRect) => {
    const x = ((clientX - rect.left) / rect.width) * CHART_W;
    const idx = Math.round(((x - PAD.left) / plotW) * last);
    setHover(Math.max(0, Math.min(last, idx)));
  };

  return (
    <section aria-labelledby="outlook-title">
      <div className="home-block-head">
        <h2 id="outlook-title">Cash in 13 weeks</h2>
        <Link to="/ai">Weekly forecast</Link>
      </div>

      <p className="outlook-figure">{money(forecast.endingCash13w, currency)}</p>
      <p className="outlook-caption">
        {change === 0
          ? "Flat against today."
          : `${money(Math.abs(change), currency)} ${change > 0 ? "more" : "less"} than today, from scheduled invoices, bills and typical spending.`}
      </p>

      <div className="outlook-plot">
        <svg
          className="outlook-chart"
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          role="img"
          aria-label={`Projected cash balance by week, from ${money(forecast.startingCash, currency)} today to ${money(forecast.endingCash13w, currency)} in 13 weeks`}
          onMouseMove={(e) => onMove(e.clientX, e.currentTarget.getBoundingClientRect())}
          onMouseLeave={() => setHover(null)}
          onTouchStart={(e) =>
            onMove(e.touches[0].clientX, e.currentTarget.getBoundingClientRect())
          }
          onTouchMove={(e) => onMove(e.touches[0].clientX, e.currentTarget.getBoundingClientRect())}
        >
          <line
            x1={PAD.left}
            x2={CHART_W - PAD.right}
            y1={yOf(0)}
            y2={yOf(0)}
            stroke="var(--rule-strong)"
            strokeWidth="1"
          />
          {active && hover !== null ? (
            <line
              x1={xOf(hover)}
              x2={xOf(hover)}
              y1={PAD.top - 6}
              y2={yOf(0)}
              stroke="var(--rule-strong)"
              strokeWidth="1"
            />
          ) : null}
          <path d={areaPath} fill="var(--ink)" fillOpacity="0.05" stroke="none" />
          <path
            d={path}
            fill="none"
            stroke="var(--ink)"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {lowIdx !== 0 && lowIdx !== last ? (
            <circle
              cx={xOf(lowIdx)}
              cy={yOf(points[lowIdx].value)}
              r="4"
              fill="var(--sheet)"
              stroke={points[lowIdx].value < 0 ? "var(--rubric)" : "var(--ink)"}
              strokeWidth="2"
            />
          ) : null}
          <circle
            cx={xOf(last)}
            cy={yOf(points[last].value)}
            r="4.5"
            fill="var(--ink)"
            stroke="var(--paper)"
            strokeWidth="2"
          />
          {active && hover !== null ? (
            <circle
              cx={xOf(hover)}
              cy={yOf(active.value)}
              r="5"
              fill="var(--ink)"
              stroke="var(--paper)"
              strokeWidth="2"
            />
          ) : null}
          <text x={PAD.left} y={CHART_H - 6}>
            Today
          </text>
          <text x={CHART_W - PAD.right} y={CHART_H - 6} textAnchor="end">
            {forecast.weeks[forecast.weeks.length - 1]?.label ?? ""}
          </text>
        </svg>
        {active && hover !== null ? (
          <div
            className="outlook-tip"
            role="status"
            style={{
              left: `${(xOf(hover) / CHART_W) * 100}%`,
              transform: `translateX(${hover > last * 0.7 ? "-100%" : hover < last * 0.3 ? "0" : "-50%"})`,
            }}
          >
            <span>{active.label}</span>
            <strong>{money(active.value, currency)}</strong>
          </div>
        ) : null}
      </div>

      <dl className="outlook-facts">
        <div>
          <dt>Today</dt>
          <dd>{money(forecast.startingCash, currency)}</dd>
        </div>
        <div>
          <dt>Lowest point, {forecast.lowestCashWeekLabel}</dt>
          <dd className={forecast.lowestCashBalance < 0 ? "is-bad" : ""}>
            {money(forecast.lowestCashBalance, currency)}
          </dd>
        </div>
        <div>
          <dt>Overdue you could still collect</dt>
          <dd>{money(forecast.overdueCollectible, currency)}</dd>
        </div>
      </dl>
    </section>
  );
}
