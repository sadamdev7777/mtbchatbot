import { SectionFrame } from "@/components/shell/section-tabs";
import { requireSection } from "@/lib/session";

export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireSection("broadcast");
  return <SectionFrame title="Broadcast" description="One message to many customers." phoneTabs={false} tabs={[{ key: "broadcast", label: "Broadcasts", href: "/broadcast" }, { key: "templates", label: "Messages", href: "/broadcast/templates" }]}>{children}</SectionFrame>;
}
