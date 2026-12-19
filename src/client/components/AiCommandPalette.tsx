/**
 * Global AI Command Palette (`⌘K` / `Ctrl+K`).
 *
 * Unifies instant navigation, quick ledger creation, live record search, and direct
 * Gemini 4 Ledger AI prompts in one keyboard-first palette.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  FileText,
  Landmark,
  LayoutDashboard,
  Plus,
  Receipt,
  Search,
  Sparkles,
  Users,
  Wallet,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useAgentSession } from "../lib/agent";
import { useExpenses, useResourceList } from "../lib/api";
import type { ClientRow, InvoiceRow } from "../lib/api";
import { money } from "../lib/format";
import type { SessionPermissions } from "../lib/session";

type CommandItem = {
  id: string;
  group: string;
  label: string;
  sub?: string;
  icon: LucideIcon;
  moduleKey?: string;
  run: () => void;
};

export function AiCommandPalette({
  open,
  onClose,
  permissions,
}: {
  open: boolean;
  onClose: () => void;
  permissions: SessionPermissions;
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

    // AI direct ask / quick capture always first when typing a query
    if (q.length >= 2 && agent) {
      list.push({
        id: "ask-helium",
        group: "Ledger AI",
        label: `Ask Ledger AI (Helium): "${q}"`,
        sub: "Fast answer grounded in your live books",
        icon: Sparkles,
        run: () => {
          onClose();
          agent.ask(q, { openDrawer: true, tier: "fast" });
        },
      });
      list.push({
        id: "ask-neon",
        group: "Ledger AI",
        label: `Deep Analysis (Gemini 4 Neon): "${q}"`,
        sub: "Multi-step CFO & CPA reasoning",
        icon: Sparkles,
        run: () => {
          onClose();
          agent.ask(q, { openDrawer: true, tier: "pro" });
        },
      });
    }

    const staticNav: Array<{
      id: string;
      group: string;
      label: string;
      sub?: string;
      to: string;
      icon: LucideIcon;
      moduleKey?: string;
    }> = [
      {
        id: "nav-ai",
        group: "Intelligence",
        label: "AI Intelligence Hub",
        sub: "CFO Brief, Month-End Close, 13-Week Cash Forecast, Quick Capture",
        to: "/ai",
        icon: Sparkles,
        moduleKey: "reports",
      },
      {
        id: "nav-dash",
        group: "Navigate",
        label: "Dashboard",
        to: "/",
        icon: LayoutDashboard,
        moduleKey: "dashboard",
      },
      {
        id: "nav-inv",
        group: "Navigate",
        label: "Invoices",
        to: "/invoices",
        icon: Receipt,
        moduleKey: "invoices",
      },
      {
        id: "nav-exp",
        group: "Navigate",
        label: "Expenses",
        to: "/expenses",
        icon: Wallet,
        moduleKey: "expenses",
      },
      {
        id: "nav-cli",
        group: "Navigate",
        label: "Clients",
        to: "/clients",
        icon: Users,
        moduleKey: "clients",
      },
      {
        id: "nav-acc",
        group: "Navigate",
        label: "Accounting & Close",
        to: "/accounting",
        icon: BookOpen,
        moduleKey: "accounting",
      },
      {
        id: "nav-bank",
        group: "Navigate",
        label: "Bank Reconciliation",
        to: "/banking/reconcile",
        icon: Landmark,
        moduleKey: "banking",
      },
      {
        id: "nav-rep",
        group: "Navigate",
        label: "Financial Reports",
        to: "/reports",
        icon: BarChart3,
        moduleKey: "reports",
      },
      {
        id: "rep-pl",
        group: "Reports",
        label: "Profit and Loss Statement",
        to: "/reports/profit-loss",
        icon: BarChart3,
        moduleKey: "reports",
      },
      {
        id: "rep-bs",
        group: "Reports",
        label: "Balance Sheet",
        to: "/reports/balance-sheet",
        icon: BarChart3,
        moduleKey: "reports",
      },
      {
        id: "rep-cf",
        group: "Reports",
        label: "Cash Flow Statement",
        to: "/reports/cash-flow",
        icon: BarChart3,
        moduleKey: "reports",
      },
      {
        id: "rep-tb",
        group: "Reports",
        label: "Trial Balance",
        to: "/reports/trial-balance",
        icon: BarChart3,
        moduleKey: "reports",
      },
      {
        id: "new-inv",
        group: "Create",
        label: "New Invoice",
        to: "/invoices/new",
        icon: Plus,
        moduleKey: "invoices",
      },
      {
        id: "new-exp",
        group: "Create",
        label: "New Expense",
        to: "/expenses/new",
        icon: Plus,
        moduleKey: "expenses",
      },
      {
        id: "new-est",
        group: "Create",
        label: "New Estimate",
        to: "/estimates/new",
        icon: FileText,
        moduleKey: "estimates",
      },
      {
        id: "new-cli",
        group: "Create",
        label: "New Client",
        to: "/clients/new",
        icon: Plus,
        moduleKey: "clients",
      },
      {
        id: "new-bill",
        group: "Create",
        label: "New Vendor Bill",
        to: "/bills/new",
        icon: Plus,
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
          icon: item.icon,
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
          icon: Users,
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
          label: `Invoice #${inv.invoiceNumber || inv.sourceId} — ${org || "Client"}`,
          sub: `${statusLabel} · ${money(inv.amount, inv.currencyCode ?? undefined)}`,
          icon: Receipt,
          run: () => go(`/invoices/${inv.sourceId}`),
        });
        if (list.length > 32) break;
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
          label: `${exp.vendor || "Expense"} · ${money(exp.amount, currency)}`,
          sub: `${exp.date || ""} ${category ? `· ${category}` : ""}`,
          icon: Wallet,
          run: () => go(`/expenses/${expId}`),
        });
        if (list.length > 38) break;
      }
    }

    return list.slice(0, 18);
  }, [query, agent, clients.data, invoices.data, expenses.data, permissions]);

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
        aria-label="Command palette and Ledger AI"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cmd-input-row">
          <Search size={16} />
          <input
            ref={inputRef}
            type="text"
            placeholder="Search records, jump to a report, or ask Ledger AI anything…"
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
          <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div className="cmd-list">
          {items.length === 0 ? (
            <div className="cmd-empty">No matches. Press Enter to ask Ledger AI.</div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const isAi = item.group === "Ledger AI";
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`cmd-item ${idx === selectedIdx ? "is-selected" : ""} ${isAi ? "is-ai" : ""}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={item.run}
                >
                  <Icon size={15} className="cmd-item-icon" />
                  <div className="cmd-item-text">
                    <div className="cmd-item-label">{item.label}</div>
                    {item.sub ? <div className="cmd-item-sub">{item.sub}</div> : null}
                  </div>
                  <span className="cmd-item-group">{item.group}</span>
                  <ArrowRight size={13} className="cmd-item-arrow" />
                </button>
              );
            })
          )}
        </div>

        <div className="cmd-foot">
          <span>↑↓ Navigate</span>
          <span>↵ Open / Ask</span>
          <span>⌘J Copilot Drawer</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
}
