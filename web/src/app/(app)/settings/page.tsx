import { redirect } from "next/navigation";
import { SettingsHome } from "@/components/settings/settings-home";
import { settingsItems } from "@/lib/roles";
import { getMe } from "@/lib/session";

export const metadata = { title: "Settings" };

export default async function SettingsIndex() {
  const items = settingsItems((await getMe()).role);
  if (items.length === 1) redirect(items[0].href);
  return <SettingsHome items={items} />;
}
