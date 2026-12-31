import { redirect } from "next/navigation";
import { NightJobSettings } from "@/components/night/night-settings";
import { getMe } from "@/lib/session";

export const metadata = { title: "Night job" };

export default async function Page() {
  if ((await getMe()).role === "staff") redirect("/morning-report/bot");
  return <NightJobSettings />;
}
