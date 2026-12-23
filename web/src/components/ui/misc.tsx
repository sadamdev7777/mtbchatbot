import Link from "next/link";
import * as React from "react";
import { cn, initials } from "@/lib/utils";

type Tone = "neutral" | "brand" | "warn" | "danger" | "info" | "success" | "ai";
const tones: Record<Tone, string> = {
  neutral: "bg-chip text-body",
  brand: "bg-brand-soft text-brand-darker",
  warn: "bg-warn-soft text-warn-ink border border-warn-line",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
  success: "bg-success-soft text-success",
  ai: "bg-ai-soft text-ai-dark",
};

export function Badge({ tone = "neutral", className, children, style }: { tone?: Tone; className?: string; children: React.ReactNode; style?: React.CSSProperties }) {
  return <span style={style} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", tones[tone], className)}>{children}</span>;
}

export function Card({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("ui-card rounded-xl border border-line bg-white", className)} {...props}>{children}</div>;
}

export function CardHeader({ title, description, action }: { title: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3 md:px-5 md:py-4">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold text-ink md:text-base">{title}</h2>
        {description ? <p className="mt-0.5 text-[13px] text-muted md:text-sm">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Avatar({ name, colour = "#0E7C66", size = 36, light = false }: { name: string | null | undefined; colour?: string; size?: number; light?: boolean }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold"
      style={{ width: size, height: size, fontSize: size * 0.36, background: light ? "#E6F4F0" : colour, color: light ? "#0B2B26" : "#FFFFFF" }}
    >
      {initials(name)}
    </span>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold text-ink md:text-2xl">{title}</h1>
        {description ? <p className="mt-0.5 text-[13px] text-muted md:mt-1 md:text-sm">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function SubTabs({ tabs, active }: { tabs: { key: string; label: string; href: string }[]; active: string }) {
  return (
    <nav aria-label="Sections" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line [scrollbar-width:none]">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === active ? "page" : undefined}
          className={cn(
            "-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold no-underline",
            t.key === active ? "border-brand text-brand-darker" : "border-transparent text-muted hover:text-ink",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <p className="text-sm font-semibold text-ink">{title}</p>
      {children ? <div className="text-sm text-muted">{children}</div> : null}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "warn" | "brand" }) {
  return (
    <Card className={cn("h-full p-3 md:p-4", tone === "warn" && "border-warn-line bg-warn-soft")}>
      <p className="text-xs font-medium text-muted md:text-[13px]">{label}</p>
      <p className={cn("mt-0.5 text-xl font-bold tabular-nums md:mt-1 md:text-2xl", tone === "warn" ? "text-warn-ink" : "text-ink")}>{value}</p>
      {sub ? <p className="mt-0.5 text-xs text-muted">{sub}</p> : null}
    </Card>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50", checked ? "bg-brand" : "bg-input")}
    >
      <span className={cn("inline-block h-5 w-5 rounded-full bg-white shadow transition-transform", checked ? "translate-x-5" : "translate-x-0.5")} />
    </button>
  );
}

/** Grey bars in place of content that is still loading, so a screen never sits empty with the word "Loading". */
export function Skeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-3", className)} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton h-5" style={{ width: `${[92, 78, 85, 64, 88, 72][i % 6]}%` }} />)}
    </div>
  );
}
