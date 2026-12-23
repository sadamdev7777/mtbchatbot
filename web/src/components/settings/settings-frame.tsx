"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { GROUPS, SECTION, SectionIcon } from "./sections";

export interface SettingsItem { key: string; label: string; href: string }

/** Settings pages: a menu at the side on a computer, a way back to the list on a phone. The list itself has neither. */
export function SettingsFrame({ items, children }: { items: SettingsItem[]; children: React.ReactNode }) {
  const path = usePathname();
  const on = items.find((i) => path === i.href || path.startsWith(i.href + "/"));
  if (!on) return <div className="mx-auto max-w-[1080px] p-4 md:p-8">{children}</div>;
  return (
    <div className="mx-auto grid max-w-[1280px] grid-cols-1 gap-4 p-3 md:grid-cols-[236px_minmax(0,1fr)] md:gap-9 md:p-8">
      <nav aria-label="Settings" className="sticky top-8 hidden flex-col gap-5 self-start md:flex">
        <Link href="/settings" className="px-3 text-2xl font-bold tracking-tight text-ink no-underline hover:text-ink">Settings</Link>
        {GROUPS.map((g) => {
          const list = items.filter((i) => SECTION[i.key]?.group === g);
          return list.length ? (
            <div key={g} className="flex flex-col gap-0.5">
              <p className="px-3 pb-1 text-xs font-semibold text-muted">{g}</p>
              {list.map((i) => (
                <Link key={i.key} href={i.href} aria-current={on.key === i.key ? "page" : undefined}
                  className={cn("flex h-11 items-center gap-3 rounded-xl px-2.5 text-sm font-semibold no-underline", on.key === i.key ? "bg-white text-ink shadow-sm hover:text-ink" : "text-body hover:bg-white/70 hover:text-ink")}><SectionIcon k={i.key} size={28} />{i.label}</Link>
              ))}
            </div>
          ) : null;
        })}
      </nav>
      <div className="flex min-w-0 flex-col gap-4 md:gap-5">
        <header className="flex items-center gap-3.5 px-1 md:px-0">
          {items.length > 1 ? <Link href="/settings" aria-label="All settings" className="-ml-1 flex h-11 w-9 shrink-0 items-center justify-center text-ink md:hidden"><svg width="11" height="18" viewBox="0 0 11 18" fill="none" stroke="currentColor" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 1.500L1.500 9 9 16.500" /></svg></Link> : null}
          <span className="hidden md:block"><SectionIcon k={on.key} size={48} /></span>
          <div className="min-w-0"><h1 className="text-xl font-bold tracking-tight">{on.label}</h1><p className="text-[13px] text-muted md:text-sm">{SECTION[on.key].hint}</p></div>
        </header>
        {children}
      </div>
    </div>
  );
}
