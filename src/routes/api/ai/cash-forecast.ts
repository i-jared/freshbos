import { createFileRoute } from "@tanstack/react-router";
import { apiHandlers, callDb } from "../../../server/rpc";

/** GET /api/ai/cash-forecast?weeks=13&currency=USD: 13-week rolling cash flow projection. */
export const Route = createFileRoute("/api/ai/cash-forecast")({
  server: {
    handlers: apiHandlers({
      GET: ({ request }) => {
        const url = new URL(request.url);
        const rawWeeks = Number(url.searchParams.get("weeks"));
        const weeks = Number.isInteger(rawWeeks) && rawWeeks >= 4 && rawWeeks <= 26 ? rawWeeks : 13;
        const currency = url.searchParams.get("currency")?.trim() || undefined;
        return callDb(request, "ai.cashForecast", { weeks, currency });
      },
    }),
  },
});
