"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, Empty, Skeleton } from "@/components/ui/misc";
import { CopyField } from "@/components/ui/copy-field";
import { FUNCTIONS_URL } from "@/lib/env";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

interface Channel { id: string; display_name: string; phone_display: string | null; waba_id: string | null; phone_number_id: string | null; quality_rating: string | null; messaging_tier: string | null; webhook_verify_token: string }

/** Meta's quality colour in words. */
export function quality(q: string | null): { label: string; hint: string; bad: boolean; tone: string } {
  if (q === "GREEN") return { label: "Good quality", hint: "Customers are not blocking or reporting your messages.", bad: false, tone: "text-success" };
  if (q === "YELLOW") return { label: "Quality is dropping", hint: "Some customers blocked or reported you. Send fewer broadcasts for a few days.", bad: true, tone: "text-warn-ink" };
  if (q === "RED") return { label: "Poor quality", hint: "Meta may limit the number. Stop broadcasts until this is green again.", bad: true, tone: "text-danger" };
  return { label: "Quality not known yet", hint: "Meta has not rated the number yet.", bad: false, tone: "text-body" };
}
/** "TIER_1K" → "1,000". */
function limit(t: string | null): string | null {
  const m = /^TIER_(\d+)(K?)$/.exec(t ?? "");
  return m ? (Number(m[1]) * (m[2] ? 1000 : 1)).toLocaleString("en-MY") : t === "TIER_UNLIMITED" ? "No limit" : null;
}

export function ChannelSettings() {
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [meta, setMeta] = useState<string>("");
  useEffect(() => {
    const sb = supabaseBrowser();
    sb.from("channels").select("*").order("created_at").then(({ data }) => setChannels((data ?? []) as Channel[]));
    sb.rpc("rpc_integration_flags").then(({ data }) => setMeta((data as Record<string, string>)?.meta_whatsapp ?? "?"));
  }, []);
  return (
    <div className="flex flex-col gap-4">
      {meta && meta !== "connected" ? (
        <p role="note" className="rounded-2xl bg-warn-soft px-5 py-4 text-sm text-warn-ink">
          WhatsApp is not connected, so no message reaches customers. <Link href="/settings/integrations" className="font-semibold">Connect it</Link>
        </p>
      ) : null}
      {channels === null ? <Skeleton rows={4} /> : !channels.length ? <Card><Empty title="No WhatsApp number yet" /></Card> : channels.map((c) => {
        const q = quality(c.quality_rating), l = limit(c.messaging_tier);
        return (
          <Card key={c.id} className="overflow-hidden">
            <div className="p-5 md:p-7">
              <p className="text-[13px] text-muted">{c.display_name}</p>
              <p className="mt-0.5 text-[28px] font-extrabold leading-tight tracking-tight md:text-[40px]">{c.phone_display ?? "No number"}</p>
              <dl className="mt-6 grid gap-6 border-t border-line pt-5 sm:grid-cols-2">
                <div><dt className="text-[13px] text-muted">Quality, checked every 15 minutes</dt><dd className={cn("text-xl font-bold", q.tone)}>{q.label}</dd><dd className="mt-0.5 text-[13px] text-body">{q.hint}</dd></div>
                <div><dt className="text-[13px] text-muted">New customers you can message first, each day</dt><dd className="text-xl font-bold">{l ?? "Not known yet"}</dd><dd className="mt-0.5 text-[13px] text-body">Replies to customers who wrote to you do not count.</dd></div>
              </dl>
            </div>
            <details className="group border-t border-line">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-sm font-semibold hover:bg-panel md:px-7 [&::-webkit-details-marker]:hidden">Technical details<span className="text-[13px] text-brand-darker group-open:hidden">Show</span><span className="hidden text-[13px] text-brand-darker group-open:inline">Hide</span></summary>
              <div className="grid gap-4 px-5 pb-6 md:grid-cols-2 md:px-7">
                {c.waba_id ? <CopyField label="WhatsApp Business Account ID" value={c.waba_id} /> : null}
                {c.phone_number_id ? <CopyField label="Phone number ID" value={c.phone_number_id} /> : null}
                <CopyField label="Webhook URL" value={`${FUNCTIONS_URL}/wa-webhook`} />
                <CopyField label="Verify token" value={c.webhook_verify_token} />
              </div>
            </details>
          </Card>
        );
      })}
    </div>
  );
}
