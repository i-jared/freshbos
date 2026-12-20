import { DecimalInput } from "../components/decimal-input";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Link2, MessageSquareText, Trash2 } from "lucide-react";
import { APP_NAME, APP_SLUG } from "../../shared/app-info";
import { SettingsNavigation } from "../components/SettingsNavigation";
import { AccessSettings, CopyValue } from "../lit/Settings";
import { MCP_EXAMPLE_PROMPTS, TOKEN_PLACEHOLDER, mcpClientGuides } from "../../shared/mcp-connect";
import type { McpClientGuide } from "../../shared/mcp-connect";
import { apiGet, apiSend, errorMessage } from "../lib/api";
import { Loading } from "../components/ui";
import { useToast } from "../components/toast";
type ApiTokenRecord = {
  id: string;
  userSourceId: string;
  name: string;
  tokenPrefix: string;
  readOnly: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
};

type ConnectedApp = {
  id: string;
  clientId: string;
  clientName: string;
  redirectHost: string;
  readOnly: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
};

const TOKENS_KEY = ["auth-tokens"] as const;
const APPS_KEY = ["connected-apps"] as const;

function formatDate(iso: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function KeyOptions() {
  const [days, setDays] = useState("");
  return (
    <details>
      <summary>Key permissions and expiration</summary>
      <div className="lit-pair">
        <label>
          Expires in days
          <DecimalInput
            maxDecimals={0}
            maxIntegerDigits={4}
            name="days"
            placeholder="Never"
            value={days}
            onValueChange={(_, text) => setDays(text)}
          />
        </label>
        <label className="lit-check">
          <input type="checkbox" name="readonly" /> Read-only access
        </label>
      </div>
    </details>
  );
}

export function McpSettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();

  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tokensQuery = useQuery({
    queryKey: TOKENS_KEY,
    queryFn: () => apiGet<{ data: ApiTokenRecord[]; mcpUrl?: string | null }>("/api/auth/tokens"),
  });

  const appsQuery = useQuery({
    queryKey: APPS_KEY,
    queryFn: () => apiGet<{ data: ConnectedApp[] }>("/api/auth/connected-apps"),
  });

  const handleDisconnect = async (app: ConnectedApp) => {
    if (!window.confirm(`Disconnect "${app.clientName}"? It loses access right away.`)) return;
    setRevokingId(app.id);
    setError(null);
    try {
      await apiSend(`/api/auth/connected-apps/${encodeURIComponent(app.id)}`, "DELETE");
      await qc.invalidateQueries({ queryKey: APPS_KEY });
      toast(`Disconnected "${app.clientName}"`, "success");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRevokingId(null);
    }
  };

  // APP_URL when the server has one, else the address this page was opened at.
  const mcpUrl = tokensQuery.data?.mcpUrl || `${window.location.origin}/api/mcp`;

  const guides = mcpClientGuides(mcpUrl, TOKEN_PLACEHOLDER);
  const apps = appsQuery.data?.data ?? [];
  return (
    <div className="lit-settings">
      <SettingsNavigation current="mcp" />
      {tokensQuery.isLoading ? (
        <Loading />
      ) : tokensQuery.isError ? (
        <p role="alert">
          Couldn’t load API keys.{" "}
          <button className="lit-action" onClick={() => void tokensQuery.refetch()}>
            Retry
          </button>
        </p>
      ) : (
        <AccessSettings
          keys={(tokensQuery.data?.data ?? []).map((k) => ({ ...k, prefix: k.tokenPrefix }))}
          keyOptions={<KeyOptions />}
          mcpUrl={mcpUrl}
          exampleUrl={window.location.origin + "/api/business-profile"}
          slug={APP_SLUG}
          onCreate={async (name, options) => {
            const res = await apiSend<{ token: string; data: ApiTokenRecord }>(
              "/api/auth/tokens",
              "POST",
              { name, ...options },
            );
            await qc.invalidateQueries({ queryKey: TOKENS_KEY });
            return { id: res.data.id, plaintext: res.token };
          }}
          onRevoke={async (id) => {
            await apiSend(`/api/auth/tokens/${encodeURIComponent(id)}`, "DELETE");
            await qc.invalidateQueries({ queryKey: TOKENS_KEY });
          }}
        >
          <details>
            <summary>Assistant setup guides</summary>
            <ConnectGuides guides={guides} />
          </details>
        </AccessSettings>
      )}
      {error && <p role="alert">{error}</p>}
      {appsQuery.isError ? (
        <p role="alert">Couldn’t load connected apps.</p>
      ) : appsQuery.isLoading ? (
        <Loading />
      ) : (
        <section
          className="card"
          style={{ padding: 20, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}
        >
          <h2 style={{ margin: 0, fontSize: 16 }}>Connected apps</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
            Assistants that sign in to {APP_NAME} (Claude, ChatGPT, Codex, Cursor and others) are
            listed here. Disconnect one to stop its access right away.
          </p>
          {apps.length === 0 ? (
            <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
              No connected apps.
            </p>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {apps.map((app) => (
                <div
                  key={app.id}
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "10px 12px",
                    border: "1px solid var(--border, var(--border))",
                    borderRadius: 8,
                  }}
                >
                  <div style={{ display: "grid", gap: 2, minWidth: 0 }}>
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}
                    >
                      <Link2 size={14} />
                      <strong>{app.clientName}</strong>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {app.redirectHost}
                      </span>
                      <span className="badge">{app.readOnly ? "Read-only" : "Read & write"}</span>
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      Connected {formatDate(app.createdAt)} · Last used {formatDate(app.lastUsedAt)}
                      {app.expiresAt ? ` · Expires ${formatDate(app.expiresAt)} unless used` : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => handleDisconnect(app)}
                    disabled={revokingId === app.id}
                    style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                  >
                    <Trash2 size={13} /> {revokingId === app.id ? "Disconnecting..." : "Disconnect"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      <ExamplePrompts />
    </div>
  );
}

/** Renders `**bold**` and `` `code` `` in guide steps. */
function StepText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith("**") ? (
          <strong key={i}>{part.slice(2, -2)}</strong>
        ) : part.startsWith("`") ? (
          <code key={i}>{part.slice(1, -1)}</code>
        ) : (
          part
        ),
      )}
    </>
  );
}

function ConnectGuides({ guides }: { guides: McpClientGuide[] }) {
  const [activeId, setActiveId] = useState(guides[0]?.id ?? "");
  const active = guides.find((g) => g.id === activeId) ?? guides[0];
  if (!active) return null;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12, minWidth: 0 }}>
      <div
        className="tabs"
        role="tablist"
        aria-label="AI assistant"
        style={{ flexWrap: "wrap", marginBottom: 0 }}
      >
        {guides.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            id={`mcp-tab-${g.id}`}
            aria-selected={g.id === active.id}
            aria-controls="mcp-tab-panel"
            className={`tab ${g.id === active.id ? "active" : ""}`}
            style={{ padding: "8px 12px" }}
            onClick={() => setActiveId(g.id)}
          >
            {g.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="mcp-tab-panel"
        aria-labelledby={`mcp-tab-${active.id}`}
        style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 10, minWidth: 0 }}
      >
        <ol
          style={{
            margin: 0,
            paddingLeft: 20,
            display: "grid",
            gap: 6,
            fontSize: 13.5,
            minWidth: 0,
            overflowWrap: "anywhere",
          }}
        >
          {active.steps.map((step) => (
            <li key={step}>
              <StepText text={step} />
            </li>
          ))}
        </ol>
        {active.snippet ? (
          <CopyValue value={active.snippet.value} label="setup instructions" />
        ) : null}
        {active.oauth ? (
          <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
            Sign-in uses OAuth, so there's no token to copy. Your {APP_NAME} must be reachable over
            HTTPS.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function CopyPromptButton({ prompt }: { prompt: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };
  return (
    <button
      type="button"
      className="btn btn-secondary"
      onClick={copy}
      aria-label={`Copy prompt: ${prompt}`}
      style={{ padding: "4px 10px", fontSize: 12, flexShrink: 0 }}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy"}
    </button>
  );
}

function ExamplePrompts() {
  return (
    <section
      className="card"
      style={{ padding: 20, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}
    >
      <h2 style={{ margin: 0, fontSize: 16 }}>Things to try</h2>
      <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
        Once connected, ask your assistant in plain language. Prompts marked "Write" need a
        connection with write access.
      </p>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 300px), 1fr))",
          gap: 8,
        }}
      >
        {MCP_EXAMPLE_PROMPTS.map((example) => (
          <div
            key={example.prompt}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "10px 12px",
              border: "1px solid var(--border, var(--border))",
              borderRadius: 8,
              minWidth: 0,
            }}
          >
            <MessageSquareText size={15} style={{ flexShrink: 0, opacity: 0.7 }} />
            <span style={{ flex: 1, minWidth: 0, fontSize: 13.5 }}>
              {example.prompt}
              {example.writes ? (
                <span className="badge" style={{ marginLeft: 6 }}>
                  Write
                </span>
              ) : null}
            </span>
            <CopyPromptButton prompt={example.prompt} />
          </div>
        ))}
      </div>
    </section>
  );
}
