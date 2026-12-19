import { createFileRoute } from "@tanstack/react-router";
import { AiHubPage } from "../../client/pages/ai-hub";

export const Route = createFileRoute("/ai")({
  staticData: { module: "reports" },
  component: AiHubPage,
});
