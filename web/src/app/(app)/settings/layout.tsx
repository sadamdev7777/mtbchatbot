import { SettingsFrame } from "@/components/settings/settings-frame";
import { settingsItems } from "@/lib/roles";
import { requireSection } from "@/lib/session";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const me = await requireSection("settings");
  return <SettingsFrame items={settingsItems(me.role)}>{children}</SettingsFrame>;
}
