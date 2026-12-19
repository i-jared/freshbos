/**
 * Client-side Cloudflare Agents SDK session provider (`useAgent` + `useAgentChat`).
 *
 * Connects each authenticated user to their isolated `AccountingAgent` Durable Object room
 * (`user-<userSourceId>`), syncs the active UI route/context, supports switching between
 * Gemini 4 Helium (fast) and Gemini 4 Neon (deep), handles human-in-the-loop tool approvals,
 * and invalidates React Query caches automatically whenever the agent writes to the ledger.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAgent } from "agents/react";
import { useAgentChat } from "@cloudflare/ai-chat/react";
import type {
  AccountingAgentContext,
  AccountingAgentState,
} from "../../server/ai/accounting-agent";

export type ModelTier = "fast" | "pro";

export type AgentMessage = {
  id: string;
  role: string;
  parts?: unknown[];
};

export type AgentSession = {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggleOpen: () => void;
  connected: boolean;
  busy: boolean;
  messages: AgentMessage[];
  error: string | null;
  tier: ModelTier;
  setTier: (tier: ModelTier) => void;
  ask: (text: string, opts?: { openDrawer?: boolean; tier?: ModelTier }) => void;
  stop: () => void;
  clear: () => void;
  decide: (approvalId: string, approved: boolean) => void;
  pendingFollowups: AccountingAgentState["pendingFollowups"];
  dismissFollowup: (id: string) => void;
};

const READ_ONLY_TOOLS = new Set([
  "get_business_profile",
  "get_dashboard_summary",
  "get_books_health",
  "get_cash_forecast",
  "run_financial_report",
  "list_records",
  "get_record",
  "find_duplicate_expenses",
  "draft_collection_email",
]);

export function agentToolName(part: Record<string, unknown>): string | null {
  if (typeof part.toolName === "string") return part.toolName;
  if (typeof part.type === "string" && part.type.startsWith("tool-")) return part.type.slice(5);
  return null;
}

export function agentToolFinished(part: Record<string, unknown>): boolean {
  return part.state === "output-available" || part.output !== undefined;
}

const AgentContext = createContext<AgentSession | null>(null);

export function useAgentSession(): AgentSession | null {
  return useContext(AgentContext);
}

export function AgentProvider({
  userSourceId,
  userName,
  pathname,
  pageTitle,
  children,
}: {
  userSourceId: string;
  userName: string;
  pathname: string;
  pageTitle: string;
  children: ReactNode;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [tier, setTierState] = useState<ModelTier>("fast");
  const [connected, setConnected] = useState(false);
  const [pendingFollowups, setPendingFollowups] = useState<
    AccountingAgentState["pendingFollowups"]
  >([]);
  const seenWrites = useRef(0);

  const instanceName = useMemo(
    () => `user-${userSourceId.replaceAll(/[^A-Za-z0-9_-]/g, "_")}`,
    [userSourceId],
  );

  const context = useMemo<AccountingAgentContext>(
    () => ({ pathname, title: pageTitle }),
    [pathname, pageTitle],
  );

  const agent = useAgent<AccountingAgentState>({
    agent: "accounting-agent",
    name: instanceName,
    onOpen: () => setConnected(true),
    onClose: () => setConnected(false),
    onStateUpdate: (state) => {
      if (state?.modelTier) setTierState(state.modelTier);
      if (Array.isArray(state?.pendingFollowups)) {
        setPendingFollowups(state.pendingFollowups);
      }
    },
  });

  const chat = useAgentChat({
    agent,
    body: { modelTier: tier, context, userName },
  });
  const {
    messages,
    sendMessage,
    clearHistory,
    stop,
    status,
    isStreaming,
    addToolApprovalResponse,
  } = chat;
  const chatError = (chat as { error?: Error | null }).error ?? null;

  useEffect(() => {
    if (!connected) return;
    agent.call("setActiveContext", [context]).catch(() => {});
  }, [connected, context, agent]);

  // Refresh TanStack Query caches whenever a mutating ledger tool completes.
  useEffect(() => {
    let writes = 0;
    for (const msg of messages) {
      for (const raw of msg.parts ?? []) {
        const part = raw as Record<string, unknown>;
        const name = agentToolName(part);
        if (name && !READ_ONLY_TOOLS.has(name) && agentToolFinished(part)) {
          writes += 1;
        }
      }
    }
    if (writes > seenWrites.current) {
      seenWrites.current = writes;
      void qc.invalidateQueries();
    }
  }, [messages, qc]);

  const busy = isStreaming || status === "submitted";

  const setTier = useCallback(
    (next: ModelTier) => {
      setTierState(next);
      agent.call("setModelTier", [next]).catch(() => {});
    },
    [agent],
  );

  const dismissFollowup = useCallback(
    (id: string) => {
      setPendingFollowups((prev) => prev.filter((f) => f.id !== id));
      agent.call("dismissFollowup", [id]).catch(() => {});
    },
    [agent],
  );

  const ask = useCallback(
    (text: string, opts?: { openDrawer?: boolean; tier?: ModelTier }) => {
      const content = text.trim();
      if (!content) return;
      if (opts?.openDrawer !== false) setOpen(true);
      if (opts?.tier && opts.tier !== tier) {
        setTier(opts.tier);
      }
      void sendMessage({ text: content });
    },
    [sendMessage, tier, setTier],
  );

  const toggleOpen = useCallback(() => setOpen((v) => !v), []);

  const session = useMemo<AgentSession>(
    () => ({
      open,
      setOpen,
      toggleOpen,
      connected,
      busy,
      messages: messages as AgentMessage[],
      error: chatError ? chatError.message || "Ledger AI could not complete that request." : null,
      tier,
      setTier,
      ask,
      stop: () => void stop(),
      clear: () => clearHistory(),
      decide: (id, approved) => void addToolApprovalResponse({ id, approved }),
      pendingFollowups,
      dismissFollowup,
    }),
    [
      open,
      toggleOpen,
      connected,
      busy,
      messages,
      chatError,
      tier,
      setTier,
      ask,
      stop,
      clearHistory,
      addToolApprovalResponse,
      pendingFollowups,
      dismissFollowup,
    ],
  );

  return <AgentContext.Provider value={session}>{children}</AgentContext.Provider>;
}
