"use client";
import { useCallback, useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Card, CardHeader, Toggle } from "@/components/ui/misc";
import { NOTIFICATION_EVENTS } from "@/lib/notification-events";
import { enablePush as enablePushOnDevice, pushState as readPushState, type PushState } from "@/lib/push";
import { playChime } from "@/lib/sound";
import { cn } from "@/lib/utils";
import { supabaseBrowser } from "@/lib/supabase/client";

export function NotificationSettings() {
  const me = useMe();
  const sb = supabaseBrowser();
  const [prefs, setPrefs] = useState<Record<string, { sound: boolean; push: boolean; every?: boolean }>>({});
  const [quiet, setQuiet] = useState<{ start: string; end: string } | null>(null);
  const [pushState, setPushState] = useState<PushState>("unknown");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const { data } = await sb.from("notification_prefs").select("event, sound, push, every");
    setPrefs(Object.fromEntries((data ?? []).map((p) => [p.event, { sound: p.sound, push: p.push, every: p.every }])));
    const { data: m } = await sb.from("members").select("push_quiet_hours").eq("id", me.member_id).single();
    setQuiet(m?.push_quiet_hours ?? null);
    setPushState(await readPushState());
  }, [sb, me.member_id]);
  useEffect(() => { load(); }, [load]);

  async function setPref(event: string, field: "sound" | "push" | "every", v: boolean) {
    const cur = prefs[event] ?? { sound: true, push: true, every: false };
    const next = { ...cur, [field]: v };
    setPrefs({ ...prefs, [event]: next });
    await sb.from("notification_prefs").upsert({ company_id: me.company_id, member_id: me.member_id, event, ...next }, { onConflict: "member_id,event" });
  }

  async function enablePush() {
    setMsg("");
    const r = await enablePushOnDevice(sb, me);
    if (r.state !== "on") { setPushState(r.state); if (r.error) setMsg(r.error); return; }
    setMsg("Alerts are on for this device.");
    load();
  }
  async function disablePush() {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
      await sub.unsubscribe();
    }
    load();
  }
  async function saveQuiet(q: { start: string; end: string } | null) {
    setQuiet(q);
    await sb.from("members").update({ push_quiet_hours: q }).eq("id", me.member_id);
  }

  const events = NOTIFICATION_EVENTS.filter((e) => me.role !== "accounts" || ["receipt_review", "message_failed", "morning_report"].includes(e.key));
  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardHeader title="This device" description="Alerts are switched on separately on each phone and computer." />
        <div className="flex flex-col gap-3 p-5 text-sm">
          {pushState === "ios_install" ? (
            <div role="note" className="rounded-lg border border-info-line bg-info-soft p-3 text-info">
              <p className="font-semibold">iPhone and iPad: add MTB Inbox to your Home Screen first</p>
              <ol className="mt-1 list-decimal pl-5"><li>Open this page in Safari.</li><li>Tap the Share button, then &ldquo;Add to Home Screen&rdquo;.</li><li>Open MTB Inbox from the Home Screen and come back here to turn on push.</li></ol>
            </div>
          ) : null}
          {pushState === "unsupported" ? <p className="text-muted">This browser does not support push. You will still hear a sound while MTB Inbox is open.</p> : null}
          {pushState === "denied" ? <p className="text-danger">Notifications are blocked for this site. Allow them in the browser settings, then reload.</p> : null}
          {pushState === "no_key" ? <p className="text-warn-ink">Web Push is not set up yet. The owner can generate the keys in Settings › Integrations. Until then, only the browser sound plays.</p> : null}
          {pushState === "off" || pushState === "no_key" ? <div><Button onClick={enablePush}>Turn on alerts here</Button></div> : null}
          {pushState === "on" ? <div className="flex items-center gap-3"><span className="font-semibold text-success">Alerts are on.</span><Button size="sm" variant="secondary" onClick={disablePush}>Turn off</Button></div> : null}
          <div><Button size="sm" variant="ghost" onClick={playChime}>Play test sound</Button></div>
          {msg ? <p role="status">{msg}</p> : null}
        </div>
      </Card>
      <Card>
        <div className="grid grid-cols-[minmax(0,1fr)_52px_52px] items-end gap-2 border-b border-line px-4 py-3 md:grid-cols-[minmax(0,1fr)_80px_80px] md:px-6">
          <h2 className="text-[15px] font-bold">Tell me when</h2><span className="text-center text-xs font-semibold text-muted">Sound</span><span className="text-center text-xs font-semibold text-muted">Alert</span>
        </div>
        <ul>{events.map((e) => {
          const p = prefs[e.key] ?? { sound: true, push: true };
          return (
            <li key={e.key} className="grid min-h-[60px] grid-cols-[minmax(0,1fr)_52px_52px] items-center gap-2 border-b border-line px-4 py-3 text-sm last:border-0 md:grid-cols-[minmax(0,1fr)_80px_80px] md:px-6">
              <span className="font-medium">{e.label}</span>
              <span className="flex justify-center"><Toggle checked={p.sound} onChange={(v) => setPref(e.key, "sound", v)} label={`Sound for ${e.label}`} /></span>
              <span className="flex justify-center"><Toggle checked={p.push} onChange={(v) => setPref(e.key, "push", v)} label={`Alert for ${e.label}`} /></span>
              {e.key === "customer_replied" ? (
                <span role="group" aria-label="How often" className="col-span-3 flex w-fit gap-1 rounded-xl bg-chip p-1 text-[13px]">{([[false, "Once per chat"], [true, "Every message"]] as const).map(([v, l]) => (
                  <button key={l} type="button" aria-pressed={!!p.every === v} onClick={() => setPref(e.key, "every", v)} className={cn("h-8 rounded-lg px-3 font-semibold", !!p.every === v ? "bg-white text-ink" : "text-body")}>{l}</button>))}</span>
              ) : null}
            </li>
          );
        })}</ul>
      </Card>
      <Card>
        <CardHeader title="My quiet hours" description="No push during these hours. Notifications still show in the app." />
        <div className="flex flex-wrap items-end gap-3 p-5 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={!!quiet} onChange={(e) => saveQuiet(e.target.checked ? { start: "23:00", end: "07:00" } : null)} /> Use quiet hours</label>
          {quiet ? (
            <>
              <Field label="From" htmlFor="q-start"><Input id="q-start" type="time" value={quiet.start} onChange={(e) => saveQuiet({ ...quiet, start: e.target.value })} /></Field>
              <Field label="To" htmlFor="q-end"><Input id="q-end" type="time" value={quiet.end} onChange={(e) => saveQuiet({ ...quiet, end: e.target.value })} /></Field>
            </>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
