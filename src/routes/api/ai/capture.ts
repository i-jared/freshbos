import { createFileRoute } from "@tanstack/react-router";
import { CaptureInput } from "../../../server/ops/domain-ai-native";
import { apiHandlers, callDb, readJson } from "../../../server/rpc";

/** POST /api/ai/capture: natural-language ledger capture -> structured editable proposal. */
export const Route = createFileRoute("/api/ai/capture")({
  server: {
    handlers: apiHandlers({
      POST: async ({ request }) =>
        callDb(request, "ai.capture", await readJson(request, CaptureInput)),
    }),
  },
});
