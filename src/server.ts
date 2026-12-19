/**
 * Worker entry (`entrypoint` in cloudflare.config.ts). TanStack Start serves the app shell and every API route
 * (src/routes/api/**). This module also exports:
 *   - `FreshbosDatabaseDO`: the single SQLite-backed Durable Object holding the accounting ledger.
 *   - `AccountingAgent`: the Cloudflare Agents SDK (`AIChatAgent`) Durable Object powering Ledger AI.
 *
 * `/agents/*` HTTP & WebSocket traffic is guarded by strict Origin validation (anti-CSWSH),
 * live Freshbos session authentication, and per-user agent room isolation before reaching
 * Cloudflare Agents SDK's `routeAgentRequest`.
 *
 * Also handles receipts emailed in through Cloudflare Email Routing (docs/receipts.md).
 */
import handler from "@tanstack/react-start/server-entry";
import { routeAgentRequest } from "agents";
import { env } from "cloudflare:workers";

import { AccountingAgent as BaseAccountingAgent } from "./server/ai/accounting-agent";
import { handleWellKnown } from "./server/auth/forward";
import { withDocumentHeaders } from "./server/document-headers";
import { withErrorTrackingMeta } from "./server/observability/browser-config";
import { instrumentDurableObject, withErrorTracking } from "./server/observability/sentry";
import { handleReceiptEmail } from "./server/receipts/email-handler";
import type { IncomingEmail } from "./server/receipts/email-handler";
import { callOp, databaseStub } from "./server/rpc";
import { FreshbosDatabaseDO as DatabaseDO } from "./server/runtime/database-do";
import { loadRuntimeConfig } from "./server/runtime/env";

const workerEnv = env as unknown as Record<string, unknown>;

export const FreshbosDatabaseDO = instrumentDurableObject(workerEnv, DatabaseDO);
export const AccountingAgent = BaseAccountingAgent;

function isLocalOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}

/** Validates Origin for /agents/* (including WebSocket upgrades) to prevent CSWSH. */
function isAgentOriginAllowed(
  request: Request,
  runtimeEnv: ReturnType<typeof loadRuntimeConfig>["runtimeEnv"],
): boolean {
  const origin = request.headers.get("origin");
  if (!origin) {
    // Allow non-browser same-origin requests outside WebSocket upgrades; in production reject originless WS upgrades.
    const isUpgrade = (request.headers.get("upgrade") ?? "").toLowerCase() === "websocket";
    return !(runtimeEnv.production && isUpgrade);
  }
  if (origin === "null") return false;
  try {
    if (new URL(origin).host === new URL(request.url).host) return true;
  } catch {
    return false;
  }
  const allowed = new Set(
    [runtimeEnv.appUrl, ...runtimeEnv.allowedOrigins]
      .filter((o): o is string => Boolean(o))
      .map((o) => {
        try {
          return new URL(o).origin;
        } catch {
          return o;
        }
      }),
  );
  if (allowed.has(origin)) return true;
  if (!runtimeEnv.production && isLocalOrigin(origin)) return true;
  return false;
}

function jsonErr(status: number, error: string): Response {
  return new Response(JSON.stringify({ ok: false, error }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function handleAuthenticatedAgentRequest(
  request: Request,
  cfEnv: Cloudflare.Env,
): Promise<Response> {
  const { runtimeEnv } = loadRuntimeConfig(cfEnv);
  if (!isAgentOriginAllowed(request, runtimeEnv)) {
    return jsonErr(403, "Cross-origin agent connection blocked");
  }

  // Verify live Freshbos session via FreshbosDatabaseDO.
  const sessionRes = await callOp(request, "auth.session");
  const payload = sessionRes.ok
    ? (sessionRes.data as {
        authenticated?: boolean;
        user?: { sourceId?: string; role?: string } | null;
      })
    : null;

  if (!payload?.authenticated || !payload.user?.sourceId) {
    return jsonErr(401, "Authentication required for agent connection");
  }

  // Enforce per-user agent room isolation: /agents/accounting-agent/user-<userSourceId>
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean); // ["agents", "accounting-agent", "<instance>", ...]
  const agentSlug = parts[1] ?? "";
  const instanceName = parts[2] ?? "";
  const expectedInstance = `user-${payload.user.sourceId.replaceAll(/[^A-Za-z0-9_-]/g, "_")}`;
  if (agentSlug !== "accounting-agent" || instanceName !== expectedInstance) {
    return jsonErr(403, "Forbidden agent workspace");
  }

  const agentResponse = await routeAgentRequest(request, cfEnv);
  return agentResponse ?? jsonErr(404, "Agent endpoint not found");
}

export default withErrorTracking(workerEnv, {
  async fetch(request: Request, ...rest: unknown[]): Promise<Response> {
    const url = new URL(request.url);

    // 1. Authenticated Cloudflare Agents SDK WebSocket & RPC routing (/agents/*)
    if (url.pathname.startsWith("/agents/")) {
      return handleAuthenticatedAgentRequest(request, env);
    }

    // 2. OAuth discovery for the MCP endpoint lives at the site root, outside the /api routes.
    const wellKnown = handleWellKnown(request);
    if (wellKnown) return wellKnown;

    // 3. TanStack Start web app & REST/MCP API routes
    const response = await (
      handler.fetch as (req: Request, ...args: unknown[]) => Promise<Response>
    )(request, ...rest);
    return withErrorTrackingMeta(withDocumentHeaders(response), workerEnv);
  },

  /** Cloudflare Email Routing: a receipt sent to the inbox address becomes a draft expense. */
  async email(message: IncomingEmail, cfEnv: Cloudflare.Env): Promise<void> {
    await handleReceiptEmail(message, {
      deliver: (email) => databaseStub().receiveReceiptEmail(email),
      inboxAddress: cfEnv.RECEIPTS_EMAIL ?? null,
      // `cf dev` simulates incoming mail without Email Routing's Authentication-Results header.
      skipDmarc: cfEnv.ENVIRONMENT === "development",
    });
  },
});
