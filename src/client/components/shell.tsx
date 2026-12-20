import { sections } from "../lit/Settings";
import { settingsPaths } from "./SettingsNavigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { formatPageTitle, titleForPath } from "../lib/page-title";
import { Link, Outlet, useMatches, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Search,
  House,
  Sparkles,
  Users,
  FileText,
  Receipt,
  CreditCard,
  Wallet,
  Folder,
  Clock,
  ChartColumn,
  Blocks,
  Contact,
  Package,
  Landmark,
  Bell,
  BookOpen,
  CheckCheck,
  ChevronRight,
  HelpCircle,
  Keyboard,
  LogOut,
  Menu,
  MessageSquare,
  Settings,
  Timer,
  X,
} from "lucide-react";
import { APP_NAME, FEEDBACK_URL, REPO_URL } from "../../shared/app-info";
import { APP_COMMIT, APP_VERSION } from "../../shared/version";
import { UpdateBanner } from "./UpdateBanner";
import { useToast } from "./toast";
import { FloatingTimer, openFloatingTimer } from "./kit/FloatingTimer";
import { LitSeal } from "./LitSeal";
import { LogoMark } from "./Logo";
import { AiCommandPalette } from "./AiCommandPalette";
import { AiCopilotDrawer, askPlaceholderForPath } from "./AiCopilotDrawer";
import { NoAccessScreen } from "./route-status";
import { AgentProvider, useAgentSession } from "../lib/agent";
import { ApiError, apiGet, apiSend, errorMessage } from "../lib/api";
import { useBusinessProfile } from "../lib/business";
import { useSession } from "../lib/session";
import type { SessionHandle, SessionPermissions, SessionUser } from "../lib/session";
import { LoginScreen } from "../pages/login";
import { OnboardingWizard } from "../pages/onboarding";

export type { SessionUser } from "../lib/session";

type NavLeaf = { label: string; to: string; moduleKey?: string };
type NavEntry = {
  label: string;
  to: string;
  moduleKey?: string;
  /** Starts a new group: a little air above this entry. */
  gapBefore?: boolean;
  children?: NavLeaf[];
};

const PRIMARY_NAV: NavEntry[] = [
  { label: "Dashboard", to: "/", moduleKey: "dashboard" },
  { label: "Intelligence", to: "/ai", moduleKey: "reports" },
  { label: "Clients", to: "/clients", moduleKey: "clients", gapBefore: true },
  { label: "Estimates", to: "/estimates", moduleKey: "estimates" },
  {
    label: "Invoices",
    to: "/invoices",
    moduleKey: "invoices",
    children: [
      { label: "Recurring Templates", to: "/recurring-templates", moduleKey: "invoices" },
      { label: "Retainers", to: "/retainers", moduleKey: "invoices" },
    ],
  },
  {
    label: "Payments",
    to: "/payments",
    moduleKey: "payments",
    children: [
      { label: "Online Payments", to: "/online-payments", moduleKey: "payments" },
      { label: "Checkout Links", to: "/checkout-links", moduleKey: "payments" },
    ],
  },
  {
    label: "Expenses",
    to: "/expenses",
    moduleKey: "expenses",
    gapBefore: true,
    children: [
      { label: "Recurring Expenses", to: "/recurring-expenses", moduleKey: "expenses" },
      { label: "Mileage", to: "/mileage", moduleKey: "expenses" },
      { label: "Bills", to: "/bills", moduleKey: "bills" },
      { label: "Vendors", to: "/vendors", moduleKey: "vendors" },
      { label: "Uploads", to: "/uploads", moduleKey: "expenses" },
    ],
  },
  { label: "Projects", to: "/projects", moduleKey: "projects" },
  { label: "Time Tracking", to: "/time-tracking", moduleKey: "timeTracking" },
  {
    label: "Accounting",
    to: "/accounting",
    moduleKey: "accounting",
    gapBefore: true,
    children: [
      { label: "Journal Entries", to: "/journal-entries", moduleKey: "accounting" },
      { label: "Chart of Accounts", to: "/accounts", moduleKey: "accounting" },
      { label: "Tax Payments", to: "/tax-payments", moduleKey: "accounting" },
      { label: "Bank Reconciliation", to: "/banking/reconcile", moduleKey: "banking" },
    ],
  },
  { label: "Reports", to: "/reports", moduleKey: "reports" },
];

const UTILITY_NAV: NavEntry[] = [
  { label: "Apps", to: "/apps", moduleKey: "apps" },
  { label: "Team Members", to: "/team-members", moduleKey: "teamMembers" },
  { label: "Items and Services", to: "/items", moduleKey: "itemsAndServices" },
  { label: "Bank Connections", to: "/banking", moduleKey: "banking" },
  { label: "Settings", to: "/settings/profile" },
];

const SHORTCUTS_LIST: Array<{
  keys: [string, string];
  label: string;
  to: string;
  moduleKey: string;
}> = [
  { keys: ["g", "d"], label: "Go to Dashboard", to: "/", moduleKey: "dashboard" },
  { keys: ["g", "l"], label: "Go to Intelligence", to: "/ai", moduleKey: "reports" },
  { keys: ["g", "c"], label: "Go to Clients", to: "/clients", moduleKey: "clients" },
  { keys: ["g", "e"], label: "Go to Estimates", to: "/estimates", moduleKey: "estimates" },
  { keys: ["g", "i"], label: "Go to Invoices", to: "/invoices", moduleKey: "invoices" },
  { keys: ["g", "p"], label: "Go to Payments", to: "/payments", moduleKey: "payments" },
  { keys: ["g", "x"], label: "Go to Expenses", to: "/expenses", moduleKey: "expenses" },
  { keys: ["g", "j"], label: "Go to Projects", to: "/projects", moduleKey: "projects" },
  {
    keys: ["g", "t"],
    label: "Go to Time Tracking",
    to: "/time-tracking",
    moduleKey: "timeTracking",
  },
  { keys: ["g", "a"], label: "Go to Accounting", to: "/accounting", moduleKey: "accounting" },
  { keys: ["g", "r"], label: "Go to Reports", to: "/reports", moduleKey: "reports" },
  { keys: ["c", "i"], label: "Create New Invoice", to: "/invoices/new", moduleKey: "invoices" },
  { keys: ["c", "e"], label: "Create New Estimate", to: "/estimates/new", moduleKey: "estimates" },
  { keys: ["c", "c"], label: "Create New Client", to: "/clients/new", moduleKey: "clients" },
  { keys: ["c", "x"], label: "Create New Expense", to: "/expenses/new", moduleKey: "expenses" },
];

const DOCS_URL = `${REPO_URL}#readme`;

function canUse(permissions: SessionPermissions, moduleKey: string | undefined): boolean {
  if (!moduleKey) return true;
  return permissions.modules[moduleKey] === true;
}

/** The first main-menu page this member may open (members without Dashboard access land there instead of on "/"). */
function firstAllowedPath(permissions: SessionPermissions): string | null {
  const entry = PRIMARY_NAV.find((item) => canUse(permissions, item.moduleKey));
  return entry ? entry.to : null;
}

function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/portal" ||
    pathname === "/recovery" ||
    pathname.startsWith("/checkout/") ||
    pathname.startsWith("/c/") ||
    pathname.startsWith("/view/invoice/") ||
    pathname.startsWith("/view/estimate/")
  );
}

export function AppShell() {
  const currentPathname = useRouterState({ select: (s) => s.location.pathname });
  // Default tab title for the page ("Invoices · LIT Accounting"). A layout effect, so a page's own
  // usePageTitle (a normal effect) runs after it and wins.
  useLayoutEffect(() => {
    document.title = formatPageTitle(titleForPath(currentPathname));
  }, [currentPathname]);
  if (isPublicPath(currentPathname)) {
    return <Outlet />;
  }
  return <AuthGate pathname={currentPathname} />;
}

function AuthGate({ pathname }: { pathname: string }) {
  const session = useSession();
  const navigate = useNavigate();
  const state = session.state;

  // Signed-in users who land on /login go to the dashboard.
  useEffect(() => {
    if (state?.authenticated && pathname === "/login") navigate({ to: "/" });
  }, [state?.authenticated, pathname, navigate]);

  if (session.isLoading) {
    return (
      <div className="auth-page" aria-busy="true">
        <LogoMark size={52} />
        <p className="muted">Loading…</p>
      </div>
    );
  }

  if (!state) {
    // Recovery mode (the database couldn't start after an update): every API call answers 503.
    const body =
      session.error instanceof ApiError ? (session.error.body as { recovery?: boolean }) : null;
    if (body?.recovery) {
      return (
        <div className="auth-page">
          <div className="auth-card">
            <h1 className="auth-title">{APP_NAME} couldn't start after an update</h1>
            <p className="muted">
              The database couldn't be updated. The owner can restore it to before the update.
            </p>
            <a className="btn primary" href="/recovery">
              Go to recovery
            </a>
          </div>
        </div>
      );
    }
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h1 className="auth-title">Can't reach the server</h1>
          <p className="muted">
            {errorMessage(session.error, `${APP_NAME} couldn't load your session.`)}
          </p>
          <button type="button" className="btn primary" onClick={() => session.retry()}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (state.needsSetup) {
    return <OnboardingWizard onFinished={session.refreshSession} />;
  }

  if (!state.authenticated || !state.user) {
    return <LoginScreen onAuthenticated={session.refreshSession} />;
  }

  // The OAuth consent screen (connecting an MCP app) stands alone, without the app's navigation.
  if (pathname === "/oauth/consent") return <Outlet />;
  // The timer's pop-out window stands alone too.
  if (pathname === "/timer") return <Outlet />;

  return <AuthenticatedShell session={session} user={state.user} />;
}

function AuthenticatedShell({ session, user }: { session: SessionHandle; user: SessionUser }) {
  // Pages format money/dates with the business currency and locale, so load the profile before rendering them.
  const profile = useBusinessProfile();
  if (profile.isLoading) {
    return (
      <div className="auth-page" aria-busy="true">
        <LogoMark size={52} />
        <p className="muted">Loading…</p>
      </div>
    );
  }
  return <AuthenticatedApp session={session} user={user} />;
}

function AuthenticatedApp({ session, user }: { session: SessionHandle; user: SessionUser }) {
  const currentPath = useRouterState({ select: (s) => s.location.pathname });
  return (
    <AgentProvider
      userSourceId={user.id}
      userName={user.name}
      pathname={currentPath}
      pageTitle={titleForPath(currentPath)}
    >
      <AuthenticatedAppInner session={session} user={user} currentPath={currentPath} />
    </AgentProvider>
  );
}

function AuthenticatedAppInner({
  session,
  user,
  currentPath,
}: {
  session: SessionHandle;
  user: SessionUser;
  currentPath: string;
}) {
  const agent = useAgentSession();
  const [commandOpen, setCommandOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  // Route guard: every in-app route declares its permission module (route-tree staticData.module).
  // The server enforces access on the API too; this keeps users out of pages they can't use.
  const requiredModule = useMatches({
    select: (matches) => {
      for (let i = matches.length - 1; i >= 0; i--) {
        const m = matches[i].staticData?.module;
        if (m) return m;
      }
      return undefined;
    },
  });
  // Off-canvas navigation on small screens; closes whenever the route changes.
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => setNavOpen(false), [currentPath]);
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);
  const permissions = session.state?.permissions ?? { modules: {}, capabilities: {} };
  const routeAllowed = canUse(permissions, requiredModule);
  const navigate = useNavigate();
  const homePath = firstAllowedPath(permissions);
  // Members without the Dashboard module (e.g. employees) start on their first allowed page.
  useEffect(() => {
    if (
      !routeAllowed &&
      requiredModule === "dashboard" &&
      homePath &&
      homePath !== "/" &&
      window.location.pathname === "/"
    ) {
      void navigate({ to: homePath, replace: true });
    }
  }, [routeAllowed, requiredModule, homePath, navigate]);
  const toast = useToast();
  const chordPrefixRef = useRef<"g" | "c" | null>(null);
  const chordTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === "k") {
          e.preventDefault();
          setCommandOpen((v) => !v);
          return;
        }
        if (k === "j") {
          e.preventDefault();
          agent?.toggleOpen();
          return;
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable)
        return;
      if (e.altKey) return;

      if (e.key === "?") {
        e.preventDefault();
        setShortcutsModalOpen((v) => !v);
        return;
      }
      if (e.shiftKey) return;

      const key = e.key.toLowerCase();
      if (!chordPrefixRef.current && (key === "g" || key === "c")) {
        chordPrefixRef.current = key as "g" | "c";
        if (chordTimeoutRef.current) window.clearTimeout(chordTimeoutRef.current);
        chordTimeoutRef.current = window.setTimeout(() => {
          chordPrefixRef.current = null;
        }, 1100);
        return;
      }

      if (chordPrefixRef.current) {
        const prefix = chordPrefixRef.current;
        chordPrefixRef.current = null;
        if (chordTimeoutRef.current) window.clearTimeout(chordTimeoutRef.current);
        const match = SHORTCUTS_LIST.find((s) => s.keys[0] === prefix && s.keys[1] === key);
        if (match && canUse(permissions, match.moduleKey)) {
          e.preventDefault();
          navigate({ to: match.to });
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, permissions, agent]);

  const handleLogout = async () => {
    try {
      await session.logout();
      navigate({ to: "/login" });
    } catch (err) {
      toast(`Sign-out failed: ${errorMessage(err)}`, "error");
    }
  };

  return (
    <div className={`app-shell ${navOpen ? "nav-open" : ""} ${agent?.open ? "agent-open" : ""}`}>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <Sidebar session={session} permissions={permissions} />
      {navOpen ? (
        <div className="sidebar-scrim" aria-hidden="true" onClick={() => setNavOpen(false)} />
      ) : null}
      <div className="main">
        <TopBar
          navOpen={navOpen}
          onToggleNav={() => setNavOpen((v) => !v)}
          user={user}
          permissions={permissions}
          onOpenCommand={() => setCommandOpen(true)}
          onToggleAgent={() => agent?.toggleOpen()}
          agentOpen={Boolean(agent?.open)}
          agentConnected={Boolean(agent?.connected)}
          agentPendingCount={agent?.pendingFollowups.length ?? 0}
          pathname={currentPath}
          onOpenShortcuts={() => setShortcutsModalOpen(true)}
          onLogout={handleLogout}
        />
        <main className="content" id="main-content" tabIndex={-1}>
          {currentPath === "/" && <UpdateBanner role={permissions.role} />}
          {routeAllowed ? <Outlet /> : <NoAccessScreen homeTo={firstAllowedPath(permissions)} />}
        </main>
      </div>

      <AiCopilotDrawer pathname={currentPath} />
      <AiCommandPalette
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        permissions={permissions}
        pathname={currentPath}
      />

      {canUse(permissions, "timeTracking") ? <FloatingTimer /> : null}

      {shortcutsModalOpen ? (
        <ShortcutsModal permissions={permissions} onClose={() => setShortcutsModalOpen(false)} />
      ) : null}
    </div>
  );
}

function ShortcutsModal({
  permissions,
  onClose,
}: {
  permissions: SessionPermissions;
  onClose: () => void;
}) {
  useEscape(onClose);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        style={{ width: 540 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h3 id="shortcuts-title">Keyboard Shortcuts</h3>
          <button
            type="button"
            className="btn ghost sm"
            style={{ marginLeft: "auto" }}
            onClick={onClose}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            Press these keys one after the other, anywhere outside a text field. Press{" "}
            <kbd className="kbd">?</kbd> to toggle this list.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            {SHORTCUTS_LIST.filter((sc) => canUse(permissions, sc.moduleKey)).map((sc) => (
              <div key={sc.label} className="shortcut-row">
                <span>{sc.label}</span>
                <span style={{ display: "inline-flex", gap: 4 }}>
                  {sc.keys.map((k, idx) => (
                    <kbd key={idx} className="kbd">
                      {k}
                    </kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn primary" onClick={onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

function useEscape(onEscape: () => void) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onEscape();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onEscape]);
}

function Sidebar({
  session,
  permissions,
}: {
  session: SessionHandle;
  permissions: SessionPermissions;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const profile = useBusinessProfile();
  const businessName = session.state?.business?.name || profile.name || "Lambert Institute";
  const visiblePrimaryNav = PRIMARY_NAV.filter((entry) => canUse(permissions, entry.moduleKey)).map(
    (entry) => ({
      ...entry,
      children: entry.children?.filter((child) => canUse(permissions, child.moduleKey)),
    }),
  );
  const visibleUtilityNav = UTILITY_NAV.filter((entry) => canUse(permissions, entry.moduleKey));

  const businessHeader = (
    <>
      <LitSeal />
      <span className="lockup-divider" aria-hidden="true" />
      <span className="lockup-text">
        <span className="biz-name">{businessName}</span>
        <span className="biz-role">{APP_NAME}</span>
      </span>
    </>
  );

  return (
    <aside className="sidebar" id="app-sidebar">
      {canUse(permissions, "settings") ? (
        <Link
          to="/settings/$section"
          params={{ section: "business" }}
          className="biz-switcher"
          title="Business settings"
        >
          {businessHeader}
        </Link>
      ) : (
        <div className="biz-switcher" style={{ cursor: "default" }}>
          {businessHeader}
        </div>
      )}
      <nav className="nav" aria-label="Main">
        {visiblePrimaryNav.map((entry) => (
          <NavGroup key={entry.to} entry={entry} pathname={pathname} />
        ))}
        {visibleUtilityNav.length > 0 && <div className="nav-divider" />}
        {visibleUtilityNav.map((entry) => (
          <NavGroup key={entry.to} entry={entry} pathname={pathname} isUtility />
        ))}
      </nav>

      <div className="sidebar-footer">
        <a
          href={FEEDBACK_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="sidebar-feedback"
        >
          Feedback
        </a>
        <span
          className="sidebar-brand"
          aria-label={`${APP_NAME} ${APP_VERSION}`}
          title={`Build ${APP_COMMIT}`}
        >
          v{APP_VERSION}
        </span>
      </div>
    </aside>
  );
}

const NAV_ICONS: Record<string, typeof House> = {
  Dashboard: House,
  Intelligence: Sparkles,
  Clients: Users,
  Estimates: FileText,
  Invoices: Receipt,
  Payments: CreditCard,
  Expenses: Wallet,
  Projects: Folder,
  "Time Tracking": Clock,
  Accounting: BookOpen,
  Reports: ChartColumn,
  Apps: Blocks,
  "Team Members": Contact,
  "Items and Services": Package,
  "Bank Connections": Landmark,
  Settings,
};

function NavGroup({
  entry,
  pathname,
  isUtility = false,
}: {
  entry: NavEntry;
  pathname: string;
  isUtility?: boolean;
}) {
  const childActive =
    entry.children?.some((c) => pathname === c.to || pathname.startsWith(`${c.to}/`)) ?? false;
  const selfActive =
    pathname === entry.to ||
    (entry.to !== "/" && pathname.startsWith(`${entry.to}/`)) ||
    (entry.to === "/settings/profile" &&
      (pathname === "/settings" || pathname.startsWith("/settings/")));
  const Icon = NAV_ICONS[entry.label] ?? BookOpen;
  const [manualOpen, setManualOpen] = useState(false);

  const hasChildren = Boolean(entry.children && entry.children.length > 0);
  const isExpanded = hasChildren && (selfActive || childActive || manualOpen);

  return (
    <div className={`nav-group ${isExpanded ? "group-open" : ""}`}>
      {entry.gapBefore ? <div className="nav-gap" aria-hidden="true" /> : null}
      <div style={{ position: "relative" }}>
        <Link
          to={entry.to}
          className={`nav-item ${isUtility ? "nav-item--utility" : ""} ${selfActive || childActive ? "active" : ""}`}
        >
          <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
          <span>{entry.label}</span>
        </Link>
        {hasChildren ? (
          <button
            type="button"
            className="nav-chev-btn"
            aria-label={`${isExpanded ? "Collapse" : "Expand"} ${entry.label}`}
            aria-expanded={isExpanded}
            onClick={() => setManualOpen((v) => !v)}
          >
            <ChevronRight className={`chev ${isExpanded ? "open" : ""}`} size={15} />
          </button>
        ) : null}
      </div>
      {entry.children && isExpanded && (
        <div className="nav-sub">
          {entry.children.map((c) => {
            const isChildCurrent = pathname === c.to || pathname.startsWith(`${c.to}/`);
            return (
              <Link key={c.to} to={c.to} className={`nav-item ${isChildCurrent ? "active" : ""}`}>
                {c.label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

type NotificationItem = {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  to: string;
  read: boolean;
};

type NotificationsResponse = {
  data?: Array<Record<string, unknown>>;
  notifications?: Array<Record<string, unknown>>;
};

function relativeTime(iso: string): string {
  if (!iso) return "";
  const t = new Date(
    iso.includes("T") || iso.includes(" ") ? iso.replace(" ", "T") : iso,
  ).getTime();
  if (Number.isNaN(t)) return "";
  const diffSec = Math.round((t - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diffSec / 86400), "day");
  return new Date(t).toLocaleDateString();
}

/** Only allow in-app links from notification payloads. */
function safeInternalPath(value: unknown): string {
  const s = typeof value === "string" ? value : "";
  return s.startsWith("/") && !s.startsWith("//") ? s : "/";
}

function toNotification(raw: Record<string, unknown>, idx: number): NotificationItem {
  return {
    id: String(raw.id ?? `notif-${idx}`),
    title: String(raw.title ?? ""),
    message: String(raw.message ?? raw.text ?? ""),
    createdAt: String(raw.createdAt ?? raw.date ?? ""),
    to: safeInternalPath(raw.linkUrl ?? raw.to ?? raw.href),
    read: raw.read === true,
  };
}

function TopBar({
  navOpen,
  onToggleNav,
  user,
  permissions,
  onOpenCommand,
  onToggleAgent,
  agentOpen,
  agentConnected,
  agentPendingCount,
  pathname,
  onOpenShortcuts,
  onLogout,
}: {
  navOpen: boolean;
  onToggleNav: () => void;
  user: SessionUser;
  permissions: SessionPermissions;
  onOpenCommand: () => void;
  onToggleAgent: () => void;
  agentOpen: boolean;
  agentConnected: boolean;
  agentPendingCount: number;
  pathname: string;
  onOpenShortcuts: () => void;
  onLogout: () => Promise<void>;
}) {
  const [open, setOpen] = useState<"notifications" | "help" | "account" | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();

  const notificationsQuery = useQuery({
    queryKey: ["notifications"],
    queryFn: () => apiGet<NotificationsResponse>("/api/notifications"),
    staleTime: 30_000,
    retry: false,
    // The notifications menu shows its own error state.
    meta: { silentError: true },
  });

  const notifications = useMemo<NotificationItem[]>(() => {
    const list = notificationsQuery.data?.data ?? notificationsQuery.data?.notifications ?? [];
    return Array.isArray(list) ? list.map(toNotification) : [];
  }, [notificationsQuery.data]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const markRead = async (body: { ids?: string[]; all?: boolean }) => {
    try {
      await apiSend("/api/notifications/mark-read", "POST", body);
      await queryClient.invalidateQueries({ queryKey: ["notifications"] });
    } catch (err) {
      toast(`Couldn't update notifications: ${errorMessage(err)}`, "error");
    }
  };

  const handleNotificationClick = (n: NotificationItem) => {
    setOpen(null);
    if (!n.read) void markRead({ ids: [n.id] });
    navigate({ to: n.to });
  };

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  return (
    <header className="topbar" ref={ref}>
      <button
        type="button"
        className="icon-btn nav-toggle"
        aria-label={navOpen ? "Close navigation" : "Open navigation"}
        aria-expanded={navOpen}
        aria-controls="app-sidebar"
        onClick={onToggleNav}
      >
        {navOpen ? <X size={18} /> : <Menu size={18} />}
      </button>

      {/* The ask line: one place to question the books, find a record or jump to a page. */}
      <button
        type="button"
        className="ask-line"
        aria-label="Ask the ledger or search (Command K)"
        aria-keyshortcuts="Meta+K Control+K"
        onClick={onOpenCommand}
      >
        <Search size={17} aria-hidden="true" />
        <span className="ask-text">{askPlaceholderForPath(pathname)}</span>
        <kbd className="ask-kbd">⌘K</kbd>
      </button>

      <div className="spacer" />

      <button
        type="button"
        className={`copilot-btn ${agentOpen ? "is-open" : ""}`}
        aria-label={agentOpen ? "Close agent" : "Ask agent"}
        title={agentOpen ? "Close the ledger assistant (⌘J)" : "Open the ledger assistant (⌘J)"}
        aria-pressed={agentOpen}
        aria-keyshortcuts="Meta+J Control+J"
        onClick={onToggleAgent}
      >
        <span className={`copilot-dot ${agentConnected ? "live" : ""}`} aria-hidden="true" />
        <span className="agent-label">
          Ask<span className="agent-word"> agent</span>
        </span>
        {agentPendingCount > 0 ? (
          <span className="copilot-count" aria-label={`${agentPendingCount} follow-ups`}>
            {agentPendingCount}
          </span>
        ) : null}
      </button>

      <div className="dropdown">
        <button
          type="button"
          className="icon-btn"
          title="Notifications"
          aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
          onClick={() => setOpen(open === "notifications" ? null : "notifications")}
        >
          <Bell size={18} />
          {unreadCount > 0 ? (
            <span className="notif-badge">{unreadCount > 9 ? "9+" : unreadCount}</span>
          ) : null}
        </button>
        {open === "notifications" && (
          <div className="menu" style={{ width: 360 }}>
            <div className="notif-head">
              <span>Notifications</span>
              {unreadCount > 0 ? (
                <button
                  type="button"
                  className="link-btn"
                  style={{ width: "auto" }}
                  onClick={() => markRead({ all: true })}
                >
                  <CheckCheck size={13} /> Mark all as read
                </button>
              ) : null}
            </div>
            <div style={{ maxHeight: 360, overflowY: "auto" }}>
              {notificationsQuery.isLoading ? (
                <div className="notif-empty">Loading…</div>
              ) : notificationsQuery.isError ? (
                <div className="notif-empty">Couldn't load notifications.</div>
              ) : notifications.length === 0 ? (
                <div className="notif-empty">You're all caught up.</div>
              ) : (
                notifications.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className={`notif-item ${n.read ? "" : "unread"}`}
                    onClick={() => handleNotificationClick(n)}
                  >
                    <span className="notif-title">{n.title}</span>
                    {n.message ? <span className="notif-msg">{n.message}</span> : null}
                    {n.createdAt ? (
                      <span className="faint notif-when">{relativeTime(n.createdAt)}</span>
                    ) : null}
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      <div className="dropdown">
        <button
          type="button"
          className="icon-btn"
          title="Help"
          aria-label="Help"
          onClick={() => setOpen(open === "help" ? null : "help")}
        >
          <HelpCircle size={18} />
        </button>
        {open === "help" && (
          <div className="menu" style={{ width: 235 }} onClick={() => setOpen(null)}>
            <a href={DOCS_URL} target="_blank" rel="noopener noreferrer">
              <BookOpen size={16} /> Documentation
            </a>
            <a href={FEEDBACK_URL} target="_blank" rel="noopener noreferrer">
              <MessageSquare size={16} /> Send feedback / report a bug
            </a>
            {canUse(permissions, "timeTracking") ? (
              <button type="button" onClick={() => openFloatingTimer()}>
                <Timer size={16} /> Open timer
              </button>
            ) : null}
            <button type="button" onClick={onOpenShortcuts}>
              <Keyboard size={16} /> Keyboard shortcuts
            </button>
          </div>
        )}
      </div>

      <div className="dropdown">
        <button
          type="button"
          className="avatar-btn"
          title={`${user.name} (${user.email})`}
          aria-label="Account menu"
          onClick={() => setOpen(open === "account" ? null : "account")}
        >
          <span>{user.initials}</span>
        </button>
        {open === "account" && (
          <div className="account-menu">
            <div className="account-menu-head">
              <span className="avatar">{user.initials}</span>
              <div style={{ minWidth: 0 }}>
                <div className="name">{user.name}</div>
                <div
                  className="muted"
                  style={{ fontSize: 14, overflow: "hidden", textOverflow: "ellipsis" }}
                >
                  {user.email}
                </div>
              </div>
            </div>
            {sections.map(({ id, label, Icon }) =>
              id === "workspace" && !canUse(permissions, "settings") ? null : (
                <button
                  type="button"
                  key={id}
                  onClick={() => {
                    setOpen(null);
                    void navigate({ to: settingsPaths[id] });
                  }}
                >
                  <Icon size={16} />
                  {label}
                </button>
              ),
            )}
            <button
              type="button"
              onClick={() => {
                setOpen(null);
                void onLogout();
              }}
            >
              <LogOut size={16} /> Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

export function Section({
  title,
  actions,
  children,
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="card mb">
      {title && (
        <div className="card-head">
          <h2>{title}</h2>
          {actions && <div className="actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
