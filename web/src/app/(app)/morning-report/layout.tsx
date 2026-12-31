import { SectionFrame } from "@/components/shell/section-tabs";
import { requireSection } from "@/lib/session";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const me = await requireSection("morning");
  // Staff only have the questions about their own packages.
  if (me.role === "staff") return <SectionFrame title="Bot questions">{children}</SectionFrame>;
  return <SectionFrame title="Morning report" tabs={[{ key: "sales", label: "Sales", href: "/morning-report" }, { key: "bot", label: "Bot review", href: "/morning-report/bot" }, { key: "night", label: "Schedule", href: "/morning-report/night-job" }]}>{children}</SectionFrame>;
}
