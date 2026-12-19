import { createFileRoute } from "@tanstack/react-router";
import { apiHandlers, callDb } from "../../../server/rpc";

/** GET /api/ai/close-readiness?currency=USD: books health & month-end close checks. */
export const Route = createFileRoute("/api/ai/close-readiness")({
  server: {
    handlers: apiHandlers({
      GET: ({ request }) => {
        const url = new URL(request.url);
        const currency = url.searchParams.get("currency")?.trim() || undefined;
        return callDb(request, "ai.closeReadiness", { currency });
      },
    }),
  },
});
