import { useQueryClient } from "@tanstack/react-query";
import { MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH } from "../../shared/password-policy";
import { SettingsNavigation } from "../components/SettingsNavigation";
import { PushSettings } from "../components/push-settings";
import { TwoFactorSettings } from "../components/two-factor-settings";
import { apiSend } from "../lib/api";
import { useSession, SESSION_QUERY_KEY } from "../lib/session";
import { ProfileSettings } from "../lit/Settings";
import { timeZoneOptions } from "./settings/options";

export function ProfilePage() {
  const { state } = useSession();
  const qc = useQueryClient();
  const user = state?.user;
  if (!user) return null;
  const { firstName, lastName, email, phone, timezone } = user;
  return (
    <div className="lit-settings">
      <SettingsNavigation current="profile" />
      <ProfileSettings
        profile={{ firstName, lastName, email, phone, timezone }}
        zones={timeZoneOptions(timezone)}
        minLength={MIN_PASSWORD_LENGTH}
        maxLength={MAX_PASSWORD_LENGTH}
        onSave={async (data) => {
          await apiSend("/api/auth/profile", "PUT", {
            ...data,
            phone: data.phone?.trim() || (phone ? "" : undefined),
          });
          await Promise.all([
            qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY }),
            qc.invalidateQueries({ queryKey: ["settings", "session-user"] }),
          ]);
        }}
        onPassword={async (data) => {
          await apiSend("/api/auth/change-password", "POST", data);
        }}
      />
      <TwoFactorSettings />
      <PushSettings />
    </div>
  );
}
