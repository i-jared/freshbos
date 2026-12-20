import { useState } from "react";
import type { ReactNode, FormEvent } from "react";
import { Check, Copy, KeyRound, Plus, UserRound, Settings } from "lucide-react";

export type Section = "profile" | "mcp" | "workspace";
export const sections = [
  { id: "profile", label: "Profile & security", Icon: UserRound },
  { id: "mcp", label: "API & MCP", Icon: KeyRound },
  { id: "workspace", label: "Workspace", Icon: Settings },
] as const;

export function SettingsNav({
  current,
  hrefs,
  navigate,
}: {
  current: Section;
  hrefs: Partial<Record<Section, string>>;
  navigate?: (path: string) => void;
}) {
  return (
    <header className="lit-settings-head">
      <h1>Settings</h1>
      <nav aria-label="Settings">
        {sections.map(({ id, label, Icon }) => {
          const path = hrefs[id];
          return (
            path && (
              <a
                key={id}
                href={path}
                aria-current={current === id ? "page" : undefined}
                onClick={(e) => {
                  if (
                    navigate &&
                    e.button === 0 &&
                    !e.ctrlKey &&
                    !e.metaKey &&
                    !e.altKey &&
                    !e.shiftKey
                  ) {
                    e.preventDefault();
                    navigate(path);
                  }
                }}
              >
                <Icon aria-hidden="true" size={17} />
                {label}
              </a>
            )
          );
        })}
      </nav>
    </header>
  );
}

export function Setting({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section className="lit-setting">
      <div>
        <h2>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      <div className="lit-fields">{children}</div>
    </section>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const clear = () => {
    setError("");
    setMessage("");
  };
  async function run(job: () => Promise<void>, success: string) {
    if (busy) return;
    clear();
    setBusy(true);
    try {
      await job();
      setMessage(success);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  const feedback = error ? <span role="alert">{error}</span> : <span role="status">{message}</span>;
  return { busy, clear, run, feedback };
}

type Profile = {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  timezone?: string;
};
export function ProfileSettings({
  profile,
  zones,
  onSave,
  onPassword,
  minLength = 12,
  maxLength,
}: {
  profile: Profile;
  zones?: { value: string; label: string }[];
  onSave: (data: Profile & { currentPassword?: string }) => Promise<void>;
  onPassword: (data: { currentPassword: string; newPassword: string }) => Promise<void>;
  minLength?: number;
  maxLength: number;
}) {
  const [draft, setDraft] = useState(profile);
  const [confirmEmail, setConfirmEmail] = useState("");
  const changingEmail = draft.email.trim().toLowerCase() !== profile.email.trim().toLowerCase();
  const update = (key: keyof Profile, value: string) =>
    setDraft((prev) => ({ ...prev, [key]: value }));
  const save = useAction(),
    password = useAction();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void save.run(async () => {
      const clean = {
        ...draft,
        firstName: draft.firstName.trim(),
        lastName: draft.lastName.trim(),
        email: draft.email.trim().toLowerCase(),
      };
      if (!clean.firstName) throw new Error("Enter your first name.");
      await onSave({ ...clean, ...(changingEmail ? { currentPassword: confirmEmail } : {}) });
      setDraft(clean);
      setConfirmEmail("");
    }, "Profile saved.");
  };
  const changePassword = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    void password.run(async () => {
      const newPassword = String(data.get("new"));
      if (newPassword !== data.get("confirm")) throw new Error("New passwords must match.");
      await onPassword({ currentPassword: String(data.get("current")), newPassword });
      form.reset();
    }, "Password changed. Your other devices have been signed out.");
  };
  return (
    <>
      <Setting
        title="Profile"
        note="Your name appears alongside your work. Use your email address to sign in."
      >
        <form onSubmit={submit} onChange={save.clear}>
          <fieldset disabled={save.busy}>
            <div className="lit-pair">
              <label>
                First name
                <input
                  required
                  autoComplete="given-name"
                  maxLength={100}
                  value={draft.firstName}
                  onChange={(e) => update("firstName", e.target.value)}
                />
              </label>
              <label>
                Last name
                <input
                  autoComplete="family-name"
                  maxLength={100}
                  value={draft.lastName}
                  onChange={(e) => update("lastName", e.target.value)}
                />
              </label>
            </div>
            <label>
              Email address
              <input
                required
                type="email"
                autoComplete="email"
                value={draft.email}
                onChange={(e) => update("email", e.target.value)}
              />
            </label>
            {changingEmail && (
              <label>
                Current password to change email
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={confirmEmail}
                  onChange={(e) => setConfirmEmail(e.target.value)}
                />
              </label>
            )}
            {zones && (
              <div className="lit-pair">
                <label>
                  Phone
                  <input
                    type="tel"
                    autoComplete="tel"
                    value={draft.phone ?? ""}
                    onChange={(e) => update("phone", e.target.value)}
                  />
                </label>
                <label>
                  Time zone
                  <select
                    value={draft.timezone}
                    onChange={(e) => update("timezone", e.target.value)}
                  >
                    {zones.map((z) => (
                      <option key={z.value} value={z.value}>
                        {z.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div className="lit-actions">
              <button className="lit-action primary" type="submit">
                {save.busy ? "Saving…" : "Save profile"}
              </button>
              {save.feedback}
            </div>
          </fieldset>
        </form>
      </Setting>
      <Setting
        title="Password"
        note={`Use at least ${minLength} characters. Changing your password signs you out on other devices.`}
      >
        <form onSubmit={changePassword} onChange={password.clear}>
          <fieldset disabled={password.busy}>
            <label>
              Current password
              <input required type="password" autoComplete="current-password" name="current" />
            </label>
            <div className="lit-pair">
              <label>
                New password
                <input
                  required
                  type="password"
                  autoComplete="new-password"
                  name="new"
                  minLength={minLength}
                  maxLength={maxLength}
                />
              </label>
              <label>
                Confirm new password
                <input
                  required
                  type="password"
                  autoComplete="new-password"
                  name="confirm"
                  minLength={minLength}
                  maxLength={maxLength}
                />
              </label>
            </div>
            <div className="lit-actions">
              <button className="lit-action" type="submit">
                {password.busy ? "Changing…" : "Change password"}
              </button>
              {password.feedback}
            </div>
          </fieldset>
        </form>
      </Setting>
    </>
  );
}

export function CopyValue({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("Copied");
    } catch {
      setState("Select the text to copy it manually.");
    }
    window.setTimeout(() => setState(""), 2500);
  }
  return (
    <div className="lit-copy">
      <pre>
        <code>{value}</code>
      </pre>
      <button className="lit-action" type="button" onClick={copy} aria-label={`Copy ${label}`}>
        {state === "Copied" ? <Check size={16} /> : <Copy size={16} />}{" "}
        {state === "Copied" ? "Copied" : "Copy"}
      </button>
      {state && state !== "Copied" && <span role="alert">{state}</span>}
    </div>
  );
}

type KeyInfo = {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt?: string | null;
  expiresAt?: string | null;
  readOnly?: boolean;
};
export function AccessSettings({
  keys,
  onCreate,
  onRevoke,
  mcpUrl,
  exampleUrl,
  slug,
  keyOptions,
  canWrite = true,
  children,
}: {
  keys: KeyInfo[];
  onCreate: (
    name: string,
    options: { readOnly: boolean; expiresInDays?: number },
  ) => Promise<{ plaintext: string; id: string }>;
  onRevoke: (id: string) => Promise<void>;
  mcpUrl: string;
  exampleUrl: string;
  slug: string;
  keyOptions?: ReactNode;
  canWrite?: boolean;
  children?: ReactNode;
}) {
  const [secret, setSecret] = useState<{ plaintext: string; id: string } | null>(null);
  const action = useAction();
  const config = JSON.stringify(
    {
      mcpServers: {
        [slug]: { type: "http", url: mcpUrl, headers: { Authorization: "Bearer YOUR_API_KEY" } },
      },
    },
    null,
    2,
  );
  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget,
      data = new FormData(form);
    void action.run(async () => {
      const name = String(data.get("name")).trim();
      if (!name) throw new Error("Enter a key name.");
      const days = Number(data.get("days"));
      if (data.get("days") && (!Number.isInteger(days) || days < 1 || days > 3650))
        throw new Error("Enter an expiration between 1 and 3,650 days.");
      setSecret(
        await onCreate(name, {
          readOnly: data.has("readonly"),
          ...(days ? { expiresInDays: days } : {}),
        }),
      );
      form.reset();
    }, "");
  };
  function revoke(key: KeyInfo) {
    if (!window.confirm(`Revoke “${key.name}”? Apps using this key will immediately lose access.`))
      return;
    void action.run(async () => {
      await onRevoke(key.id);
      if (secret?.id === key.id) setSecret(null);
    }, `Revoked “${key.name}”.`);
  }
  const date = (s: string) => new Date(s).toLocaleDateString(undefined, { dateStyle: "medium" });
  return (
    <>
      <Setting
        title="API keys"
        note="Use a separate key for each integration. Keys inherit your account permissions."
      >
        {!canWrite ? (
          <p>Viewers can’t create or revoke API keys.</p>
        ) : secret ? (
          <div className="lit-secret">
            <strong role="status">Copy your key now. You won’t see it again.</strong>
            <CopyValue value={secret.plaintext} label="API key" />
            <button type="button" className="lit-action" onClick={() => setSecret(null)}>
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={create}>
            <fieldset disabled={action.busy}>
              <div className="lit-key-entry">
                <label>
                  Key name
                  <input
                    required
                    name="name"
                    maxLength={100}
                    autoComplete="off"
                    placeholder="e.g. Desktop assistant"
                  />
                </label>
                <button className="lit-action primary" type="submit">
                  <Plus size={17} /> Create key
                </button>
              </div>
              {keyOptions}
            </fieldset>
          </form>
        )}
        {action.feedback}
        {!keys.length && !secret && canWrite && <p>No API keys yet.</p>}
        {keys.map((key) => (
          <div className="lit-key" key={key.id}>
            <div>
              <strong>{key.name}</strong> <code>{key.prefix}…</code>
              <p>
                {key.revokedAt ? (
                  `Revoked ${date(key.revokedAt)}`
                ) : (
                  <>
                    {key.readOnly ? "Read-only · " : ""}Created {date(key.createdAt)} ·{" "}
                    {key.lastUsedAt ? `Last used ${date(key.lastUsedAt)}` : "Never used"}
                    {key.expiresAt ? ` · Expires ${date(key.expiresAt)}` : ""}
                  </>
                )}
              </p>
            </div>
            {canWrite && !key.revokedAt && (
              <button
                className="lit-action"
                type="button"
                disabled={action.busy}
                onClick={() => revoke(key)}
              >
                Revoke
              </button>
            )}
          </div>
        ))}
      </Setting>
      <Setting title="MCP server" note="Connect an AI assistant using this server address.">
        <CopyValue label="MCP server URL" value={mcpUrl} />
        <details>
          <summary>MCP configuration</summary>
          <p>
            Replace <code>YOUR_API_KEY</code> with your key in your assistant’s private settings.
          </p>
          <CopyValue label="MCP configuration" value={config} />
        </details>
        {children}
      </Setting>
      <Setting title="REST API" note="Send your key as a bearer token with each request.">
        <details>
          <summary>Example request</summary>
          <p>
            Set the <code>LIT_API_KEY</code> environment variable before running this command.
          </p>
          <CopyValue
            label="API example"
            value={`curl -H "Authorization: Bearer $LIT_API_KEY" ${exampleUrl}`}
          />
        </details>
      </Setting>
    </>
  );
}
