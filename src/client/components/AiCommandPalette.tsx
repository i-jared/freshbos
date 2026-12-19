/**
 * The ask line, opened (`⌘K` / `Ctrl+K`).
 *
 * One input for everything: put a question to the ledger assistant, find a client, invoice,
 * estimate or expense, jump to a page or report, or start a new record. With nothing typed it
 * offers questions that suit the page you are on.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useAgentSession } from "../lib/agent";
import { startersForPath } from "./AiCopilotDrawer";
import { useExpenses, useResourceList } from "../lib/api";
import type { ClientRow, EstimateRow, InvoiceRow } from "../lib/api";
import { money } from "../lib/format";
import type { SessionPermissions } from "../lib/session";

type CommandItem = {
  id: string;
  group: string;
  label: string;
  sub?: string;
  moduleKey?: string;
  run: () => void;
};

const ASK_GROUP = "Ask the ledger";

export function AiCommandPalette({
  open,
  onClose,
  permissions,
  pathname,
}: {
  open: boolean;
  onClose: () => void;
  permissions: SessionPermissions;
  pathname: string;
}) {
  const navigate = useNavigate();
  const agent = useAgentSession();
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const can = (mod?: string) => !mod || permissions.modules[mod] === true;

  const clients = useResourceList<ClientRow>("clients", undefined, {
    enabled: open && can("clients"),
  });
  const invoices = useResourceList<InvoiceRow>("invoices", undefined, {
    enabled: open && can("invoices"),
  });
  const estimates = useResourceList<EstimateRow>("estimates", undefined, {
    enabled: open && can("estimates"),
  });
  const expenses = useExpenses(undefined, { enabled: open && can("expenses") });

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const go = (to: string) => {
    onClose();
    void navigate({ to });
  };

  const items = useMemo<CommandItem[]>(() => {
    const q = query.trim();
    const ql = q.toLowerCase();
    const list: CommandItem[] = [];

    // Questions come first: your own once you type, otherwise ones that suit this page.
    if (agent) {
      if (q.length >= 2) {
        list.push({
          id: "ask-fast",
          group: ASK_GROUP,
          label: q,
          sub: "Quick answer from your live books",
          run: () => {
            onClose();
            agent.ask(q, { openDrawer: true, tier: "fast" });
          },
        });
        list.push({
          id: "ask-deep",
          group: ASK_GROUP,
          label: q,
          sub: "Deeper analysis, takes a little longer",
          run: () => {
            onClose();
            agent.ask(q, { openDrawer: true, tier: "pro" });
          },
        });
      } else {
        for (const starter of startersForPath(pathname)) {
          list.push({
            id: `ask-${starter}`,
            group: ASK_GROUP,
            label: starter,
            run: () => {
              onClose();
              agent.ask(starter, { openDrawer: true });
            },
          });
        }
      }
    }

    const staticNav: Array<{
      id: string;
      group: string;
      label: string;
      sub?: string;
      to: string;
      moduleKey?: string;
    }> = [
      {
        id: "nav-ai",
        group: "Go to",
        label: "Intelligence",
        sub: "Brief, month-end close, cash forecast, quick capture",
        to: "/ai",
        moduleKey: "reports",
      },
      {
        id: "nav-dash",
        group: "Go to",
        label: "Dashboard",
        to: "/",
        moduleKey: "dashboard",
      },
      {
        id: "nav-inv",
        group: "Go to",
        label: "Invoices",
        to: "/invoices",
        moduleKey: "invoices",
      },
      {
        id: "nav-exp",
        group: "Go to",
        label: "Expenses",
        to: "/expenses",
        moduleKey: "expenses",
      },
      {
        id: "nav-cli",
        group: "Go to",
        label: "Clients",
        to: "/clients",
        moduleKey: "clients",
      },
      {
        id: "nav-acc",
        group: "Go to",
        label: "Accounting",
        to: "/accounting",
        moduleKey: "accounting",
      },
      {
        id: "nav-bank",
        group: "Go to",
        label: "Bank Reconciliation",
        to: "/banking/reconcile",
        moduleKey: "banking",
      },
      {
        id: "nav-rep",
        group: "Go to",
        label: "Reports",
        to: "/reports",
        moduleKey: "reports",
      },
      {
        id: "rep-pl",
        group: "Reports",
        label: "Profit and Loss",
        to: "/reports/profit-loss",
        moduleKey: "reports",
      },
      {
        id: "rep-bs",
        group: "Reports",
        label: "Balance Sheet",
        to: "/reports/balance-sheet",
        moduleKey: "reports",
      },
      {
        id: "rep-cf",
        group: "Reports",
        label: "Cash Flow",
        to: "/reports/cash-flow",
        moduleKey: "reports",
      },
      {
        id: "rep-tb",
        group: "Reports",
        label: "Trial Balance",
        to: "/reports/trial-balance",
        moduleKey: "reports",
      },
      {
        id: "new-inv",
        group: "New",
        label: "Invoice",
        to: "/invoices/new",
        moduleKey: "invoices",
      },
      {
        id: "new-exp",
        group: "New",
        label: "Expense",
        to: "/expenses/new",
        moduleKey: "expenses",
      },
      {
        id: "new-est",
        group: "New",
        label: "Estimate",
        to: "/estimates/new",
        moduleKey: "estimates",
      },
      {
        id: "new-cli",
        group: "New",
        label: "Client",
        to: "/clients/new",
        moduleKey: "clients",
      },
      {
        id: "new-bill",
        group: "New",
        label: "Vendor bill",
        to: "/bills/new",
        moduleKey: "bills",
      },
    ];

    for (const item of staticNav) {
      if (!can(item.moduleKey)) continue;
      if (
        !ql ||
        item.label.toLowerCase().includes(ql) ||
        (item.sub ?? "").toLowerCase().includes(ql)
      ) {
        list.push({
          id: item.id,
          group: item.group,
          label: item.label,
          sub: item.sub,
          run: () => go(item.to),
        });
      }
    }

    if (ql.length >= 2) {
      for (const c of (clients.data ?? []).slice(0, 200)) {
        const name = String(c.organization || `${c.firstName ?? ""} ${c.lastName ?? ""}`).trim();
        if (
          !name.toLowerCase().includes(ql) &&
          !String(c.email ?? "")
            .toLowerCase()
            .includes(ql)
        )
          continue;
        list.push({
          id: `cli-${c.sourceId}`,
          group: "Clients",
          label: name || String(c.sourceId),
          sub: String(c.email ?? ""),
          run: () => go(`/clients/${c.sourceId}`),
        });
        if (list.length > 26) break;
      }
      for (const inv of (invoices.data ?? []).slice(0, 200)) {
        const raw = inv.rawJson ?? {};
        const org = String(raw.current_organization ?? raw.organization ?? "").trim();
        const statusLabel = String(raw.display_status ?? inv.paymentStatus ?? inv.status ?? "");
        const hay = `${inv.invoiceNumber ?? ""} ${org} ${statusLabel}`.toLowerCase();
        if (!hay.includes(ql)) continue;
        list.push({
          id: `inv-${inv.sourceId}`,
          group: "Invoices",
          label: `${inv.invoiceNumber || inv.sourceId}  ${org || "Client"}`,
          sub: `${statusLabel} · ${money(inv.amount, inv.currencyCode ?? undefined)}`,
          run: () => go(`/invoices/${inv.sourceId}`),
        });
        if (list.length > 32) break;
      }
      for (const est of (estimates.data ?? []).slice(0, 200)) {
        const raw = est.rawJson ?? {};
        const org = String(raw.current_organization ?? raw.organization ?? "").trim();
        const number = String(est.estimateNumber ?? raw.estimate_number ?? est.sourceId);
        if (!`${number} ${org}`.toLowerCase().includes(ql)) continue;
        list.push({
          id: `est-${est.sourceId}`,
          group: "Estimates",
          label: `${number}  ${org || "Client"}`,
          sub: money(est.amount, est.currencyCode ?? undefined),
          run: () => go(`/estimates/${est.sourceId}`),
        });
        if (list.length > 35) break;
      }
      for (const exp of (expenses.data ?? []).slice(0, 200)) {
        const expId = exp.sourceId ?? exp.source_id ?? String(exp.id ?? "");
        const category = exp.category_name ?? "";
        const currency = exp.currencyCode ?? exp.currency_code ?? undefined;
        const hay = `${exp.vendor ?? ""} ${exp.notes ?? ""} ${category}`.toLowerCase();
        if (!hay.includes(ql)) continue;
        list.push({
          id: `exp-${expId}`,
          group: "Expenses",
          label: `${exp.vendor || "Expense"}  ${money(exp.amount, currency)}`,
          sub: [exp.date, category].filter(Boolean).join(" · "),
          run: () => go(`/expenses/${expId}`),
        });
        if (list.length > 38) break;
      }
    }

    // A short lookup ("umb", "0000012") is a search: matching records lead and the ask rows
    // follow. Anything that reads like a sentence is a question, so asking leads.
    const looksLikeQuestion = q.includes("?") || q.split(/\s+/).length >= 3;
    const asks = list.filter((item) => item.group === ASK_GROUP);
    const records = list.filter((item) => item.group !== ASK_GROUP);
    if (q && !looksLikeQuestion && records.length > 0) {
      return [...records.slice(0, 18), ...asks];
    }
    return [...asks, ...records].slice(0, 20);
  }, [
    query,
    agent,
    pathname,
    clients.data,
    invoices.data,
    estimates.data,
    expenses.data,
    permissions,
  ]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  return (
    <div className="cmd-overlay" onClick={onClose}>
      <div
        className="cmd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Ask the ledger or search"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cmd-input-row">
          <span className="ask-prompt" aria-hidden="true">
            ›
          </span>
          <input
            ref={inputRef}
            type="text"
            aria-label="Ask the ledger or search"
            placeholder="Ask a question, find a record, or go somewhere"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(items.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && items[selectedIdx]) {
                e.preventDefault();
                items[selectedIdx].run();
              }
            }}
          />
          <kbd className="ask-kbd">esc</kbd>
        </div>

        <div className="cmd-list">
          {items.length === 0 ? (
            <div className="cmd-empty">Nothing matches. Keep typing to ask the ledger.</div>
          ) : (
            items.map((item, idx) => {
              const isAi = item.group === ASK_GROUP;
              const startsGroup = idx === 0 || items[idx - 1].group !== item.group;
              return (
                <Fragment key={item.id}>
                  {startsGroup ? <div className="cmd-group-label">{item.group}</div> : null}
                  <button
                    type="button"
                    className={`cmd-item ${idx === selectedIdx ? "is-selected" : ""} ${isAi ? "is-ai" : ""}`}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={item.run}
                  >
                    <span className="cmd-item-mark" aria-hidden="true">
                      {isAi ? "›" : ""}
                    </span>
                    <div className="cmd-item-text">
                      <div className="cmd-item-label">{item.label}</div>
                      {item.sub ? <div className="cmd-item-sub">{item.sub}</div> : null}
                    </div>
                    <span className="cmd-item-hint" aria-hidden="true">
                      ↵
                    </span>
                  </button>
                </Fragment>
              );
            })
          )}
        </div>

        <div className="cmd-foot">
          <span>↑↓ move</span>
          <span>↵ {items[selectedIdx]?.group === ASK_GROUP ? "ask" : "open"}</span>
          <span>⌘J assistant</span>
        </div>
      </div>
    </div>
  );
}
