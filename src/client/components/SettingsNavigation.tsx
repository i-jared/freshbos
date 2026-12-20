import { useNavigate } from "@tanstack/react-router";
import { useSession } from "../lib/session";
import { SettingsNav } from "../lit/Settings";
import type { Section } from "../lit/Settings";

export const settingsPaths = {
  profile: "/settings/profile",
  mcp: "/settings/mcp",
  workspace: "/settings",
} as const;

export function SettingsNavigation({ current }: { current: Section }) {
  const { state } = useSession();
  const navigate = useNavigate();
  const hrefs = state?.permissions.modules.settings
    ? settingsPaths
    : { profile: settingsPaths.profile, mcp: settingsPaths.mcp };
  return (
    <SettingsNav
      current={current}
      hrefs={hrefs}
      navigate={(path) => {
        void navigate({ to: path });
      }}
    />
  );
}
