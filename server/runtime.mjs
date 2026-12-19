/**
 * Self-hosted Docker / local Linux runtime for Freshbos (zero Cloudflare hosting).
 *
 * Hosts the built Worker bundle, SQLite Durable Objects (`FreshbosDatabaseDO` and
 * `AccountingAgent`), local R2 file storage (`FILES`), and static assets locally
 * via Miniflare 5 (`workerd`), persisting all state to `DATA_DIR` (`/data` in Docker).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from "miniflare";

const rootDir = path.resolve(import.meta.dirname, "..");

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf-8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv(path.join(rootDir, ".env"));
loadDotEnv(path.join(rootDir, ".dev.vars"));

function resolveGoogleCredentials() {
  const keyFile = process.env.GOOGLE_SA_KEY_FILE?.trim();
  let project = process.env.GOOGLE_VERTEX_PROJECT?.trim() || "";
  let clientEmail = process.env.GOOGLE_CLIENT_EMAIL?.trim() || "";
  let privateKey = process.env.GOOGLE_PRIVATE_KEY?.trim() || "";
  let privateKeyId = process.env.GOOGLE_PRIVATE_KEY_ID?.trim() || "";

  if (keyFile && fs.existsSync(keyFile)) {
    const json = JSON.parse(fs.readFileSync(keyFile, "utf-8"));
    project = project || json.project_id || "";
    clientEmail = clientEmail || json.client_email || "";
    privateKey = privateKey || json.private_key || "";
    privateKeyId = privateKeyId || json.private_key_id || "";
  }

  return {
    GOOGLE_VERTEX_PROJECT: project,
    GOOGLE_VERTEX_LOCATION: process.env.GOOGLE_VERTEX_LOCATION?.trim() || "global",
    GOOGLE_CLIENT_EMAIL: clientEmail,
    GOOGLE_PRIVATE_KEY: privateKey,
    GOOGLE_PRIVATE_KEY_ID: privateKeyId,
  };
}

function findBuildOutput() {
  const workerScript = path.join(
    rootDir,
    ".cloudflare",
    "output",
    "v1",
    "workers",
    "default",
    "bundle",
    "index.js",
  );
  const clientDir = path.join(
    rootDir,
    ".cloudflare",
    "output",
    "v1",
    "workers",
    "default",
    "assets",
  );
  if (fs.existsSync(workerScript) && fs.existsSync(clientDir)) {
    return { workerScript, clientDir };
  }
  throw new Error("Could not find built Worker & assets output. Run `pnpm run build` first.");
}

function collectWorkerModules(bundleDir) {
  const modules = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.name.endsWith(".js") || entry.name.endsWith(".mjs")) {
        const rel = path.relative(bundleDir, fullPath).split(path.sep).join("/");
        modules.push({
          type: "ESModule",
          path: rel,
          contents: fs.readFileSync(fullPath),
        });
      }
    }
  };
  walk(bundleDir);
  modules.sort((a, b) =>
    a.path === "index.js" ? -1 : b.path === "index.js" ? 1 : a.path.localeCompare(b.path),
  );
  return modules;
}

const OPTIONAL_ENV_KEYS = [
  "APP_URL",
  "ALLOWED_ORIGINS",
  "ENVIRONMENT",
  "SECURE_COOKIE",
  "SETTINGS_ENCRYPTION_KEY",
  "FRESHBOS_ENCRYPTION_KEY",
  "SETUP_TOKEN",
  "ADMIN_SEED_TOKEN",
  "APP_EVENTS_RETENTION_DAYS",
  "EMAIL_PROVIDER",
  "EMAIL_API_KEY",
  "RESEND_API_KEY",
  "POSTMARK_SERVER_TOKEN",
  "EMAIL_FROM",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_SECURE",
  "SMTP_USER",
  "SMTP_PASS",
  "SMTP_FROM",
  "SMTP_ALLOW_INSECURE",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_PUBLISHABLE_KEY",
  "PLAID_CLIENT_ID",
  "PLAID_SECRET",
  "PLAID_ENV",
  "PLAID_COUNTRY_CODES",
  "SIMPLEFIN_ALLOWED_HOSTS",
  "RECEIPTS_EMAIL",
  "SENTRY_DSN",
  "SENTRY_SAMPLE_RATE",
  "SENTRY_TRACES_SAMPLE_RATE",
  "UPDATE_CHECK",
];

async function main() {
  const host = process.env.HOST?.trim() || "0.0.0.0";
  const port = Number(process.env.PORT || "8787");
  const dataDir = path.resolve(process.env.DATA_DIR?.trim() || path.join(rootDir, "data"));
  const { workerScript, clientDir } = findBuildOutput();
  const bundleDir = path.dirname(workerScript);
  const workerModules = collectWorkerModules(bundleDir);

  fs.mkdirSync(dataDir, { recursive: true });

  const gcp = resolveGoogleCredentials();
  const generatedSetupToken =
    !process.env.SETUP_TOKEN?.trim() && (process.env.ENVIRONMENT ?? "production") !== "development"
      ? crypto.randomBytes(20).toString("hex")
      : null;

  const bindings = {
    ENVIRONMENT: process.env.ENVIRONMENT?.trim() || "production",
    AI_FAST_MODEL: process.env.AI_FAST_MODEL?.trim() || "gemini-helium",
    AI_PRO_MODEL: process.env.AI_PRO_MODEL?.trim() || "gemini-4-neon",
    ...gcp,
  };

  for (const key of OPTIONAL_ENV_KEYS) {
    const val = process.env[key]?.trim();
    if (val) bindings[key] = val;
  }
  if (generatedSetupToken) {
    bindings.SETUP_TOKEN = generatedSetupToken;
  }

  const v4Options = {
    host,
    port,
    log: new Log(LogLevel.INFO),
    // Miniflare 5 persists SQLite Durable Objects and local R2 buckets here across restarts.
    resourcePersistencePath: dataDir,
    workers: [
      {
        name: "freshbos",
        modules: workerModules,
        compatibilityDate: "2026-12-01",
        compatibilityFlags: ["nodejs_compat"],
        bindings,
        r2Buckets: {
          FILES: "freshbos-receipts",
        },
        durableObjects: {
          FreshbosDatabaseDO: {
            className: "FreshbosDatabaseDO",
            useSQLite: true,
          },
          AccountingAgent: {
            className: "AccountingAgent",
            useSQLite: true,
          },
        },
        assets: {
          directory: clientDir,
          routerConfig: {
            has_user_worker: true,
            invoke_user_worker_ahead_of_assets: false,
          },
          assetConfig: {
            html_handling: "none",
            not_found_handling: "none",
          },
        },
      },
    ],
  };

  const mf = new Miniflare(convertV4MiniflareOptions(v4Options));
  const url = await mf.ready;

  console.log(
    JSON.stringify({
      event: "freshbos_started",
      url: url.toString(),
      appUrl: bindings.APP_URL || null,
      secureCookie: bindings.SECURE_COOKIE === "true",
      dataDir,
      vertexConfigured: Boolean(
        gcp.GOOGLE_VERTEX_PROJECT && gcp.GOOGLE_CLIENT_EMAIL && gcp.GOOGLE_PRIVATE_KEY,
      ),
      vertexProject: gcp.GOOGLE_VERTEX_PROJECT || null,
      fastModel: bindings.AI_FAST_MODEL,
      proModel: bindings.AI_PRO_MODEL,
    }),
  );

  // Check if first-run setup is needed and surface the setup token only while uninitialized.
  try {
    const statusRes = await mf.dispatchFetch(`${url.origin}/api/auth/session`);
    if (statusRes.ok) {
      const session = await statusRes.json();
      if (session?.needsSetup && bindings.SETUP_TOKEN) {
        console.log("\n================================================================");
        console.log("First-run owner setup token:");
        console.log(bindings.SETUP_TOKEN);
        console.log(`Open ${bindings.APP_URL || url.origin} to create the initial owner account.`);
        console.log("================================================================\n");
      }
    }
  } catch (err) {
    console.warn("Initial setup status check skipped:", err instanceof Error ? err.message : err);
  }

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down cleanly...`);
    try {
      await mf.dispose();
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("Failed to start self-hosted runtime:", err);
  process.exit(1);
});
