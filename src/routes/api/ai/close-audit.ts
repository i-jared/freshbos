import { createFileRoute } from "@tanstack/react-router";
import { CloseAuditInput } from "../../../server/ops/domain-ai-native";
import { apiHandlers, callDb, readJson } from "../../../server/rpc";

/** POST /api/ai/close-audit: AI month-end close action plan & balanced adjusting entries. */
export const Route = createFileRoute("/api/ai/close-audit")({
  server: {
    handlers: apiHandlers({
      POST: async ({ request }) =>
        callDb(request, "ai.closeAudit", await readJson(request, CloseAuditInput)),
    }),
  },
});
