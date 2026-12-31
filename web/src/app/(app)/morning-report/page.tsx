import { redirect } from "next/navigation";
import { MorningSales } from "@/components/night/morning-sales";
import { getMe } from "@/lib/session";

export const metadata = { title: "Morning report" };

export default async function Page() {
  if ((await getMe()).role === "staff") redirect("/morning-report/bot");
  return <MorningSales />;
}
