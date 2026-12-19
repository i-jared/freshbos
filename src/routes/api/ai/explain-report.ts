import { createFileRoute } from "@tanstack/react-router";
import { ExplainReportInput } from "../../../server/ops/domain-ai-native";
import { apiHandlers, callDb, readJson } from "../../../server/rpc";

/** POST /api/ai/explain-report: AI variance & margin commentary for any Freshbos report. */
export const Route = createFileRoute("/api/ai/explain-report")({
  server: {
    handlers: apiHandlers({
      POST: async ({ request }) =>
        callDb(request, "ai.explainReport", await readJson(request, ExplainReportInput)),
    }),
  },
});
