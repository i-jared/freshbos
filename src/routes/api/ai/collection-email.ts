import { createFileRoute } from "@tanstack/react-router";
import { CollectionEmailInput } from "../../../server/ops/domain-ai-native";
import { apiHandlers, callDb, readJson } from "../../../server/rpc";

/** POST /api/ai/collection-email: draft an overdue invoice follow-up email. */
export const Route = createFileRoute("/api/ai/collection-email")({
  server: {
    handlers: apiHandlers({
      POST: async ({ request }) =>
        callDb(request, "ai.collectionEmail", await readJson(request, CollectionEmailInput)),
    }),
  },
});
