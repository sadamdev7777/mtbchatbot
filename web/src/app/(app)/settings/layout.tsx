import { SettingsFrame } from "@/components/settings/settings-frame";
import { isAdmin, SETTINGS_TABS } from "@/lib/roles";
import { requireSection } from "@/lib/session";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const me = await requireSection("settings");
  const items = SETTINGS_TABS.filter((t) => t.roles.includes(me.role)).map(({ key, label, href }) => ({ key, label, href }));
  if (isAdmin(me.role)) items.push({ key: "activity", label: "Activity log", href: "/settings/activity" });
  return <SettingsFrame items={items}>{children}</SettingsFrame>;
}
