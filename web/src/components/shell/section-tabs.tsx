"use client";
import { usePathname } from "next/navigation";
import { SubTabs } from "@/components/ui/misc";

export function SectionTabs({ tabs }: { tabs: { key: string; label: string; href: string }[] }) {
  const pathname = usePathname();
  const active = [...tabs].sort((a, b) => b.href.length - a.href.length).find((t) => pathname === t.href || pathname.startsWith(t.href + "/"))?.key ?? tabs[0].key;
  return <SubTabs tabs={tabs} active={active} />;
}

export function SectionFrame({ title, description, tabs, phoneTabs = true, actions, children }: {
  title: string; description?: string; tabs?: { key: string; label: string; href: string }[]; /** Off when the other tabs only work on a computer. */ phoneTabs?: boolean; actions?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-[1760px] flex-col gap-4 p-3 md:gap-5 md:p-8">
      <div className="flex flex-wrap items-end justify-between gap-2 md:gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-ink md:text-2xl">{title}</h1>
          {description ? <p className="mt-0.5 text-[13px] text-muted md:mt-1 md:text-sm">{description}</p> : null}
        </div>
        {actions}
      </div>
      {tabs ? <div className={phoneTabs ? undefined : "hidden md:block"}><SectionTabs tabs={tabs} /></div> : null}
      {children}
    </div>
  );
}
