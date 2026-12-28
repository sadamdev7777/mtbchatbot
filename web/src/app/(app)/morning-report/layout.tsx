import { SectionFrame } from "@/components/shell/section-tabs";
import { requireSection } from "@/lib/session";

export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireSection("morning");
  return <SectionFrame title="Morning report" tabs={[{ key: "sales", label: "Sales", href: "/morning-report" }, { key: "bot", label: "Bot review", href: "/morning-report/bot" }, { key: "night", label: "Schedule", href: "/morning-report/night-job" }]}>{children}</SectionFrame>;
}
