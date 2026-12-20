import { createFileRoute } from "@tanstack/react-router";
import { ProfilePage } from "../../client/pages/profile";

// All signed-in members can manage their own profile. Workspace settings remain restricted.
export const Route = createFileRoute("/settings/profile")({ component: ProfilePage });
