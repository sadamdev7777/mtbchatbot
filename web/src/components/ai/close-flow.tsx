"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/input";
import { Badge, Card, Toggle } from "@/components/ui/misc";
import { type CloseFlow, DEFAULT_OPENING, type Opening, type OpeningStep, PRESETS, STEP_INFO, STYLE_INFO, styleOf, toFlow } from "@/lib/close-flow";
import { callFunction } from "@/lib/functions";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn, fmtDate } from "@/lib/utils";

interface Version { id: string; flow: CloseFlow; status: "testing" | "live" | "failed"; result: { total?: number; failed?: { name: string; failures: string[] }[]; error?: string; restored_from?: string }; created_at: string }

/** A test cut off by a deploy stays "testing" in the table; after 15 minutes it no longer blocks the form. */
const isTesting = (v: Version) => v.status === "testing" && Date.now() - Date.parse(v.created_at) < 15 * 60_000;

/** A short customer chat that shows the three moments the flow changes: a question, interest in a date, "let me think". */
/** The pre-written message customers arrive with from a landing page (most come from Facebook ads). */
const formSample = (pkg: string, withDate: boolean) => [`*Pertanyaan Pakej Pelancongan*\n\n*Nama:* Puan Zarina Zakaria\n*No Tel:* 0192192344\n*Bilangan Peserta:* 2 Dewasa\n*Pakej:* ${pkg}${withDate ? "\n*Tarikh Perlepasan:* 12 Mac 2027\n*Baki Tempat:* 9+" : ""}`, withDate ? "Ok jelas, boleh teruskan dengan harga" : "Bulan Mac 2027"];

const SAMPLE = ["Ada tarikh Mac 2027 untuk 4 orang?", "11–14 Mac nampak ok. Hotel berapa bintang?", "Ok nanti saya bincang dengan family dulu"];

export function CloseFlowEditor({ agentId, agentName, destination, stored, admin, onChanged }: { agentId: string; agentName: string; destination?: string | null; stored: unknown; admin: boolean; onChanged: () => void }) {
  const sb = supabaseBrowser();
  const [flow, setFlow] = useState<CloseFlow>(() => toFlow(stored));
  const [phrasesText, setPhrasesText] = useState(() => toFlow(stored).phrases.join("\n"));
  const [versions, setVersions] = useState<Version[]>([]);
  const [preview, setPreview] = useState<{ role: "customer" | "bot"; text: string }[] | null>(null);
  const [busy, setBusy] = useState<"" | "try" | "save" | "revert">("");
  const [err, setErr] = useState("");
  const wasTesting = useRef(false);

  const loadVersions = useCallback(async () => {
    const { data } = await sb.from("close_flow_versions").select("id, flow, status, result, created_at").eq("agent_id", agentId).order("created_at", { ascending: false }).limit(6);
    const list = (data ?? []) as Version[];
    setVersions(list);
    const testing = list.some(isTesting);
    if (wasTesting.current && !testing) onChanged();
    wasTesting.current = testing;
    return testing;
  }, [sb, agentId, onChanged]);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const testing = await loadVersions();
      if (!stop && testing) timer = setTimeout(tick, 8000);
    };
    tick();
    return () => { stop = true; clearTimeout(timer); };
  }, [loadVersions, busy]);

  const current = (): CloseFlow => ({ ...flow, phrases: phrasesText.split("\n").map((p) => p.trim()).filter(Boolean) });
  const set = (p: Partial<CloseFlow>) => setFlow((f) => { const n = { ...f, ...p }; return { ...n, style: styleOf(n) }; });
  const setHandover = (p: Partial<CloseFlow["handover"]>) => set({ handover: { ...flow.handover, ...p } });
  const testing = versions.some(isTesting);
  const latest = versions[0];
  const dirty = JSON.stringify({ ...current(), style: undefined }) !== JSON.stringify({ ...toFlow(stored), style: undefined });

  const setOpening = (p: Partial<Opening>) => setFlow((f) => ({ ...f, opening: { ...f.opening, ...p } }));
  const setStep = (n: number, p: Partial<OpeningStep>) => setOpening({ steps: flow.opening.steps.map((x, i) => i === n ? { ...x, ...p } : x) });
  const moveStep = (n: number, by: number) => {
    const steps = [...flow.opening.steps];
    const to = n + by;
    if (to < 0 || to >= steps.length) return;
    [steps[n], steps[to]] = [steps[to], steps[n]];
    setOpening({ steps });
  };

  async function tryIt(sample: string[] = SAMPLE) {
    setBusy("try"); setErr(""); setPreview([]);
    const chat: { role: "customer" | "bot"; text: string }[] = [];
    try {
      for (const msg of sample) {
        chat.push({ role: "customer", text: msg });
        setPreview([...chat]);
        const r = await callFunction<{ replies: string[]; handover: { reason: string } | null }>("ai-orchestrator", { action: "sandbox", agent_id: agentId, messages: chat, fixture: true, close_flow_override: current() });
        for (const rep of r.replies) chat.push({ role: "bot", text: rep });
        setPreview([...chat]);
        if (r.handover) { chat.push({ role: "bot", text: `(Handed over to staff: ${r.handover.reason})` }); setPreview([...chat]); break; }
      }
    } catch (e) { setErr((e as Error).message); }
    setBusy("");
  }

  async function save() {
    setBusy("save"); setErr("");
    try { await callFunction("ai-orchestrator", { action: "save_close_flow", agent_id: agentId, flow: current() }); wasTesting.current = true; }
    catch (e) { setErr((e as Error).message); }
    setBusy("");
  }

  async function revert(v: Version) {
    setBusy("revert"); setErr("");
    try {
      await callFunction("ai-orchestrator", { action: "revert_close_flow", version_id: v.id });
      const f = toFlow(v.flow); setFlow(f); setPhrasesText(f.phrases.join("\n")); onChanged();
    } catch (e) { setErr((e as Error).message); }
    setBusy("");
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="flex flex-col gap-4 p-5">
        <div>
          <h2 className="font-semibold">How {agentName} closes a sale</h2>
          <p className="mt-1 text-sm text-muted">Pick a style, then adjust. A change is tested first and goes live only when the tests pass.</p>
        </div>
        <div role="radiogroup" aria-label="Style" className="grid gap-2 sm:grid-cols-3">
          {(Object.keys(STYLE_INFO) as (keyof typeof STYLE_INFO)[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={flow.style === k} disabled={!admin}
              onClick={() => setFlow((f) => ({ ...f, ...PRESETS[k], handover: { ...PRESETS[k].handover }, style: k }))}
              className={cn("rounded-lg border p-3 text-left text-sm", flow.style === k ? "border-brand bg-brand-soft" : "border-input bg-white")}>
              <span className="block font-semibold">{STYLE_INFO[k].label}</span>
              <span className="mt-1 block text-xs text-muted">{STYLE_INFO[k].blurb}</span>
            </button>
          ))}
        </div>
        {flow.style === "custom" ? <p className="text-xs text-muted">Custom: your own mix of the settings below.</p> : null}

        <Field label="Next step at the end of a reply" htmlFor="cf-nudge">
          <Select id="cf-nudge" value={flow.nudge} disabled={!admin} onChange={(e) => set({ nudge: e.target.value as CloseFlow["nudge"] })}>
            <option value="every">After every answer</option><option value="alternate">Every second answer</option><option value="on_ask">Only when the customer asks what next</option>
          </Select>
        </Field>
        <Field label="Offer to start the booking" htmlFor="cf-offers">
          <Select id="cf-offers" value={flow.max_offers} disabled={!admin} onChange={(e) => set({ max_offers: Number(e.target.value) as CloseFlow["max_offers"] })}>
            <option value={1}>Once per chat</option><option value={2}>Up to twice per chat</option><option value={3}>Up to three times per chat</option>
          </Select>
        </Field>
        <Field label="Ask for name, IC and email" htmlFor="cf-details">
          <Select id="cf-details" value={flow.ask_details} disabled={!admin} onChange={(e) => set({ ask_details: e.target.value as CloseFlow["ask_details"] })}>
            <option value="after_agree">After the customer agrees to book</option><option value="after_date">As soon as the customer picks a date</option>
          </Select>
        </Field>
        <Field label="When the customer wants to think first" htmlFor="cf-think">
          <Select id="cf-think" value={flow.think_first} disabled={!admin} onChange={(e) => set({ think_first: e.target.value as CloseFlow["think_first"] })}>
            <option value="summary">Send a summary they can forward</option><option value="summary_call">Send a summary and offer a call from staff</option>
          </Select>
        </Field>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-semibold">Hand over to staff when</legend>
          <span className="flex items-center gap-3 text-sm"><Toggle label="The customer asks for a discount" checked={flow.handover.discount} disabled={!admin} onChange={(v) => setHandover({ discount: v })} /><span aria-hidden="true">The customer asks for a discount</span></span>
          <span className="flex items-center gap-3 text-sm"><Toggle label="The booking offers were not taken up" checked={flow.handover.offers_ignored} disabled={!admin} onChange={(v) => setHandover({ offers_ignored: v })} /><span aria-hidden="true">The booking offers were not taken up</span></span>
          <span className="flex items-center gap-3 text-sm"><Toggle label="The group is large" checked={flow.handover.large_group !== null} disabled={!admin} onChange={(v) => setHandover({ large_group: v ? 10 : null })} /><span aria-hidden="true">The group is large</span></span>
          {flow.handover.large_group !== null ? (
            <Field label="Large group starts at (travellers)" htmlFor="cf-group">
              <Select id="cf-group" value={flow.handover.large_group} disabled={!admin} onChange={(e) => setHandover({ large_group: Number(e.target.value) })}>
                {[6, 8, 10, 15, 20, 30].map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </Field>
          ) : null}
        </fieldset>

        <Field label="Closing lines to use" htmlFor="cf-phrases" hint={`One per line, up to 8. ${agentName} picks one that fits and adapts the date.`}>
          <Textarea id="cf-phrases" rows={3} value={phrasesText} disabled={!admin} placeholder="Nak saya bantu tempah tarikh ni?" onChange={(e) => setPhrasesText(e.target.value)} />
        </Field>

        <fieldset className="flex flex-col gap-3 border-t border-line pt-4">
          <div className="flex items-start justify-between gap-3">
            <div><legend className="font-semibold">First reply to a website enquiry</legend>
              <p className="text-sm text-muted">Most customers arrive from an ad with the &ldquo;Pertanyaan Pakej Pelancongan&rdquo; form already filled in. {agentName} follows these steps in this order instead of asking month and pax again.</p></div>
            <Toggle checked={flow.opening.on} disabled={!admin} label="Use these steps for website enquiries" onChange={(v) => setOpening({ on: v })} />
          </div>
          {flow.opening.on ? (
            <>
              <ol className="flex flex-col gap-2">
                {flow.opening.steps.map((st, n) => (
                  <li key={n} className={cn("rounded-lg border border-line p-3", !st.on && "bg-panel opacity-70")}>
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-chip text-xs font-semibold">{n + 1}</span>
                      <span className="min-w-0 flex-1 text-sm font-semibold">{STEP_INFO[st.key].label}</span>
                      {admin ? (
                        <>
                          <Button size="sm" variant="ghost" aria-label={`Move ${STEP_INFO[st.key].label} up`} disabled={n === 0} onClick={() => moveStep(n, -1)}>↑</Button>
                          <Button size="sm" variant="ghost" aria-label={`Move ${STEP_INFO[st.key].label} down`} disabled={n === flow.opening.steps.length - 1} onClick={() => moveStep(n, 1)}>↓</Button>
                          {st.key === "custom" ? <Button size="sm" variant="ghost" className="text-danger" onClick={() => setOpening({ steps: flow.opening.steps.filter((_, i) => i !== n) })}>Remove</Button>
                            : <Toggle checked={st.on} label={`${STEP_INFO[st.key].label} on`} onChange={(v) => setStep(n, { on: v })} />}
                        </>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-muted">{STEP_INFO[st.key].does}</p>
                    {STEP_INFO[st.key].wording && st.on ? (
                      <Textarea aria-label={`Wording for ${STEP_INFO[st.key].label}`} className="mt-2" rows={2} maxLength={400} disabled={!admin} value={st.text}
                        placeholder={st.key === "custom" ? "Type the line to say at this point" : "Leave empty to let the bot word it"} onChange={(e) => setStep(n, { text: e.target.value })} />
                    ) : null}
                  </li>
                ))}
              </ol>
              {admin ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="secondary" disabled={flow.opening.steps.length >= 12} onClick={() => setOpening({ steps: [...flow.opening.steps, { key: "custom", on: true, text: "" }] })}>Add your own line</Button>
                  <Button size="sm" variant="ghost" onClick={() => setOpening(structuredClone(DEFAULT_OPENING))}>Reset to default</Button>
                </div>
              ) : null}
              <label className="flex items-start gap-3 text-sm"><Toggle checked={flow.opening.price_after_yes} disabled={!admin} label="Give the price only after the customer says yes" onChange={(v) => setOpening({ price_after_yes: v })} />
                <span><span className="font-semibold">Give the price only after the customer says yes</span><span className="block text-xs text-muted">If the customer asks about price directly, {agentName} still answers.</span></span></label>
              <p className="text-xs text-muted">Write the wording the way your staff would. {agentName} fills in the customer&apos;s name, package and pax, and keeps your tone. Use <code>{"{nama ejen}"}</code> for the agent&apos;s name.</p>
              {admin ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="secondary" disabled={busy !== ""} onClick={() => tryIt(formSample(destination || "pakej ini", true))}>Try: enquiry with a date</Button>
                  <Button size="sm" variant="secondary" disabled={busy !== ""} onClick={() => tryIt(formSample(destination || "pakej ini", false))}>Try: enquiry without a date</Button>
                </div>
              ) : null}
            </>
          ) : <p className="text-sm text-muted">Off: {agentName} answers a website enquiry like any other first message.</p>}
        </fieldset>

        {admin ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => tryIt()} disabled={busy !== ""}>{busy === "try" ? "Trying…" : "Try it"}</Button>
            <Button onClick={save} disabled={busy !== "" || testing || !dirty}>{busy === "save" ? "Starting…" : testing ? "Testing…" : "Save and test"}</Button>
            {!dirty && !testing ? <span className="text-xs text-muted">No changes to save.</span> : null}
          </div>
        ) : <p className="text-xs text-muted">Only the owner or an admin can change this.</p>}
        {testing ? <p role="status" className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">Testing the new flow against the saved scenarios. This takes about 5 minutes; you can leave this page. {agentName} keeps using the current flow until the tests pass.</p> : null}
        {!testing && latest?.status === "failed" ? (
          <div role="alert" className="rounded-lg border border-danger p-3 text-sm">
            <p className="font-semibold">Not saved: {latest.result.error ? "the test could not run" : `${latest.result.failed?.length ?? 0} test(s) failed`}. {agentName} is still on the previous flow.</p>
            {latest.result.error ? <p className="mt-1">{latest.result.error}</p> : (
              <ul className="mt-1 list-disc pl-5">{(latest.result.failed ?? []).map((f) => <li key={f.name}><strong>{f.name}</strong>: {f.failures.join("; ")}</li>)}</ul>
            )}
          </div>
        ) : null}
        {err ? <p role="alert" className="text-sm text-danger">{err}</p> : null}
        <p className="text-xs text-muted">Always on, whatever the style: prices and seats come from the CRM only, never &ldquo;full&rdquo; unless 0 seats, no discount promises, no urgency wording, and the bot says it is an AI when a customer asks.</p>
      </Card>

      <div className="flex flex-col gap-5">
        <Card className="flex flex-col gap-3 p-5">
          <h2 className="font-semibold">Sample chat</h2>
          {preview === null ? <p className="text-sm text-muted">Press <strong>Try it</strong> to see how {agentName} replies with these settings, before saving. Nothing is sent to a customer.</p> : (
            <div className="flex flex-col gap-2" aria-live="polite">
              {preview.map((m, i) => (
                <p key={i} className={cn("max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm", m.role === "customer" ? "self-start bg-chip" : "self-end bg-brand-soft")}>{m.text}</p>
              ))}
              {busy === "try" ? <p className="text-xs text-muted">{agentName} is typing…</p> : null}
            </div>
          )}
        </Card>
        <Card className="flex flex-col gap-3 p-5">
          <h2 className="font-semibold">History</h2>
          {versions.length === 0 ? <p className="text-sm text-muted">No changes yet. {agentName} uses the Balanced style.</p> : (
            <ul className="flex flex-col divide-y divide-line text-sm">
              {versions.map((v, i) => (
                <li key={v.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">{fmtDate(v.created_at)} · {toFlow(v.flow).style === "custom" ? "Custom" : STYLE_INFO[toFlow(v.flow).style as keyof typeof STYLE_INFO].label}{v.result.restored_from ? " (restored)" : ""}</span>
                  <Badge tone={v.status === "live" ? "success" : v.status === "failed" ? "danger" : "warn"}>{v.status === "live" ? (i === versions.findIndex((x) => x.status === "live") ? "Live now" : "Was live") : v.status === "failed" ? "Failed tests" : isTesting(v) ? "Testing" : "Did not finish"}</Badge>
                  {admin && v.status === "live" && i !== versions.findIndex((x) => x.status === "live") ? <Button variant="secondary" size="sm" disabled={busy !== "" || testing} onClick={() => revert(v)}>Use again</Button> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
