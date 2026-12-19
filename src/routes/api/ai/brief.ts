import { createFileRoute } from "@tanstack/react-router";
import { GenerateBriefInput } from "../../../server/ops/domain-ai-native";
import { apiHandlers, callDb, readJson } from "../../../server/rpc";

/** GET /api/ai/brief (latest cached) & POST /api/ai/brief (generate fresh with Gemini 4). */
export const Route = createFileRoute("/api/ai/brief")({
  server: {
    handlers: apiHandlers({
      GET: ({ request }) => callDb(request, "ai.brief.get"),
      POST: async ({ request }) =>
        callDb(request, "ai.brief.generate", await readJson(request, GenerateBriefInput)),
    }),
  },
});
