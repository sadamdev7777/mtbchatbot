"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

interface Item { key: string; label: string; href: string }
const ABOUT: Record<string, { group: string; hint: string }> = {
  staff: { group: "Company", hint: "Who can sign in, and their teams" },
  channel: { group: "Company", hint: "Your WhatsApp number and its quality" },
  labels: { group: "Chats", hint: "Tags staff and the bot put on a chat" },
  automation: { group: "Chats", hint: "Reminders, handover and closing old chats" },
  integrations: { group: "Connections", hint: "WhatsApp, Claude, TravelCRM and others" },
  activity: { group: "Connections", hint: "Who changed what, and when" },
  notifications: { group: "You", hint: "What you are alerted about" },
};
const GROUPS = ["Company", "Chats", "Connections", "You"];

/** Settings: a menu at the side, and each page says what it is for. A phone only opens My notifications, so it has no menu. */
export function SettingsFrame({ items, children }: { items: Item[]; children: React.ReactNode }) {
  const path = usePathname();
  const on = items.find((i) => path === i.href || path.startsWith(i.href + "/"));
  return (
    <div className="mx-auto flex max-w-[1280px] flex-col gap-4 p-3 md:gap-6 md:p-8">
      <h1 className="text-xl font-bold tracking-tight md:text-2xl">Settings</h1>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[232px_minmax(0,1fr)] md:gap-8">
        <nav aria-label="Settings" className="sticky top-8 hidden flex-col gap-5 self-start md:flex">
          {GROUPS.map((g) => {
            const list = items.filter((i) => ABOUT[i.key]?.group === g);
            return list.length ? (
              <div key={g} className="flex flex-col gap-0.5">
                <p className="px-3 pb-1 text-xs font-semibold text-muted">{g}</p>
                {list.map((i) => (
                  <Link key={i.key} href={i.href} aria-current={on?.key === i.key ? "page" : undefined}
                    className={cn("flex h-11 items-center rounded-lg px-3 text-sm font-semibold no-underline", on?.key === i.key ? "bg-brand-soft text-brand-darker" : "text-body hover:bg-chip hover:text-ink")}>{i.label}</Link>
                ))}
              </div>
            ) : null;
          })}
        </nav>
        <div className="flex min-w-0 flex-col gap-4 md:gap-5">
          {on ? <div className="hidden md:block"><h2 className="text-lg font-bold">{on.label}</h2><p className="text-sm text-muted">{ABOUT[on.key]?.hint}</p></div> : null}
          {children}
        </div>
      </div>
    </div>
  );
}
