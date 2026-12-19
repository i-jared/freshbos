import { createFileRoute } from "@tanstack/react-router";
import { apiHandlers, callDb } from "../../../server/rpc";

/** GET /api/ai/status: Vertex AI & Cloudflare Agents SDK readiness. */
export const Route = createFileRoute("/api/ai/status")({
  server: {
    handlers: apiHandlers({
      GET: ({ request }) => callDb(request, "ai.status"),
    }),
  },
});
