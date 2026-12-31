"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { LearnedItem } from "@/components/night/learned-item";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Select, Textarea } from "@/components/ui/input";
import { Card, CardHeader, Skeleton } from "@/components/ui/misc";
import { callFunction } from "@/lib/functions";
import { canWrite, conversationOf, type Line, type ReviewItem, type Step, STEPS, stepOf, stepToShow } from "@/lib/review";
import { isAdmin } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn, fmtDate } from "@/lib/utils";

interface Conv { id: string; needs_staff: boolean; last_inbound_at: string | null; contact: { name: string | null } | null }
interface Person { id: string; display_name: string; role: string }
interface Team { id: string; name: string; team_members: { member_id: string }[] }
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const WHO = { customer: "Customer", bot: "Bot", staff: "Staff" } as const;
const CLOSED = "More than 24 hours since the customer last wrote, so WhatsApp only allows a template. Open the chat to send one.";
const problem = (e: unknown) => {
  const m = String((e as { message?: string })?.message ?? e);
  return m === "already_decided" ? "Somebody else already handled this one." : m === "answer_required" ? "Type the answer first." : m === "not_allowed" ? "You cannot decide this one." : m;
};

/** The few lines around the question or the mistake, with that line marked. */
function ChatPeek({ s, conv, note }: { s: ReviewItem; conv?: Conv; note: React.ReactNode }) {
  const lines = (s.payload.context ?? []) as Line[];
  const id = conversationOf(s);
  return (
    <section aria-label="Where this came from" className="flex min-w-0 flex-col gap-2.5 rounded-[20px] bg-[#E3EBE8] p-4 md:p-5">
      <div className="mb-1 flex items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="text-[17px] font-bold leading-6">Where this came from</h2>
          <p className="text-sm text-[#48605A]">{[conv?.contact?.name, s.payload.package].filter(Boolean).join(", ") || fmtDate(s.created_at)}</p></div>
        {id && conv ? <Link href={`/inbox?c=${id}`} className="flex min-h-11 shrink-0 items-start pt-0.5 text-[15px] font-semibold">Open full chat</Link> : null}
      </div>
      {lines.map((l, i) => (
        <div key={i} className={cn("max-w-[88%] rounded-2xl px-3.5 pb-2.5 pt-2", l.who === "customer" ? "self-start bg-white" : "self-end bg-[#D7EFE6]", l.mark && "ring-[3px] ring-[#FFB547]")}>
          <p className="text-xs font-semibold text-[#48605A]">{WHO[l.who]}</p>
          <p className="whitespace-pre-line break-words text-[15px] leading-[22px]">{l.text.replace(/\*/g, "")}</p>
        </div>
      ))}
      <p className="mt-auto pt-3 text-sm leading-[21px] text-[#48605A]">{note}</p>
    </section>
  );
}

const panel = "flex min-w-0 flex-col gap-4 rounded-[20px] bg-white p-5 md:p-6";
const heading = "text-[22px] font-bold leading-7 tracking-tight md:text-[28px] md:leading-9";
const area = "min-h-[104px] text-base leading-6";

function Top({ at, of, word, right }: { at: number; of: number; word: string; right?: string | null }) {
  return <div className="flex flex-wrap justify-between gap-x-3 text-sm font-semibold text-[#48605A]"><p>{word} {at} of {of}</p>{right ? <p>{right}</p> : null}</div>;
}

interface Update { id: string; question: string; before: string; answer: string }
/** Saved answers that said otherwise and are corrected along with this one. */
function Updates({ list }: { list: Update[] }) {
  const changed = list.filter((u) => u.answer !== u.before);
  if (!changed.length) return null;
  return (
    <details className="group rounded-xl bg-canvas px-4 py-3 text-sm">
      <summary className="cursor-pointer font-semibold">Also corrects {count(changed.length, "saved answer", "saved answers")}</summary>
      <ul className="mt-2 flex flex-col gap-3">{changed.map((u) => (
        <li key={u.id}><p className="font-semibold">{u.question}</p><p className="whitespace-pre-line text-muted line-through">{u.before}</p><p className="whitespace-pre-line">{u.answer || "Removed: the new answer says it all."}</p></li>))}</ul>
    </details>
  );
}

interface CardProps { s: ReviewItem; at: number; of: number; conv?: Conv; owner: string | null; canTeach: boolean; people: Person[]; onDone: (message: string) => void }

/** A question the bot had to pass on. A few words are enough; the bot's wording is shown before anything is saved or sent. */
function AnswerCard({ s, at, of, conv, owner, canTeach, people, onDone }: CardProps) {
  const p = s.payload;
  const [short, setShort] = useState<string>(p.draft ?? "");
  const [every, setEvery] = useState(!p.agent_id);
  const [worded, setWorded] = useState<{ answer: string; reply: string | null; updates: Update[] } | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const open = !!conv && canWrite(conv.last_inbound_at);
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); setErr(""); try { await fn(); } catch (e) { setErr(problem(e)); } setBusy(""); };
  const word = (reply: boolean) => run(reply ? "reply" : "teach", async () => {
    const r = await callFunction<{ answer: string; reply: string; updates: Update[] }>("ai-orchestrator", { action: "word_answer", suggestion_id: s.id, short, reply });
    setWorded({ answer: r.answer, reply: reply ? r.reply : null, updates: r.updates ?? [] });
  });
  const save = () => run("save", async () => {
    const sb = supabaseBrowser();
    const { error } = await sb.rpc("rpc_decide_suggestion", { p_id: s.id, p_decision: "approve", p_payload: { answer: worded!.answer, agent_id: every ? null : p.package_agent_id ?? p.agent_id, updates: worded!.updates.map(({ id, answer }) => ({ id, answer })) } });
    if (error) throw error;
    if (worded!.reply === null) return onDone("The bot knows this now.");
    try {
      await callFunction("wa-send", { conversation_id: conversationOf(s), kind: "text", body: worded!.reply.trim(), sender_type: "staff" });
      onDone("The bot knows this now, and the customer has your reply.");
    } catch (e) { onDone(`The bot knows this now, but the reply was not sent: ${problem(e)}`); }
  });
  const skip = () => run("skip", async () => { const { error } = await supabaseBrowser().rpc("rpc_decide_suggestion", { p_id: s.id, p_decision: "reject" }); if (error) throw error; onDone("Skipped. It will not be asked again."); });
  const ask = (member: string) => run("ask", async () => {
    const { error } = await supabaseBrowser().rpc("rpc_ask_about_suggestion", { p_id: s.id, p_member: member });
    if (error) throw error;
    onDone(`${people.find((x) => x.id === member)?.display_name ?? "They"} will be asked.`);
  });
  const hand = () => run("save", async () => { const { error } = await supabaseBrowser().rpc("rpc_answer_for_manager", { p_id: s.id, p_answer: short }); if (error) throw error; onDone("Sent. The bot learns it once a manager approves."); });
  return (
    <section className={panel}>
      <Top at={at} of={of} word="Question" right={p.asked_name ? `${p.asked_name} was asked` : owner} />
      <div><h2 className={heading}>{p.question}</h2>
        {p.times > 1 ? <p className="mt-1.5 text-[15px] text-[#48605A]">{p.times} customers asked this.</p> : null}</div>
      {worded ? (
        <>
          <label className="flex flex-col gap-1.5 text-[15px] font-semibold">The bot will say{every ? "" : ` (${p.package} only)`}
            <Textarea className={cn(area, "font-normal")} value={worded.answer} onChange={(e) => setWorded({ ...worded, answer: e.target.value })} /></label>
          {worded.reply !== null ? <label className="flex flex-col gap-1.5 text-[15px] font-semibold">Your reply to {conv?.contact?.name || "this customer"}
            <Textarea className={cn(area, "font-normal")} value={worded.reply} onChange={(e) => setWorded({ ...worded, reply: e.target.value })} /></label> : null}
          <Updates list={worded.updates} />
          <div className="flex flex-wrap gap-2.5">
            <Button size="lg" disabled={!!busy || !worded.answer.trim() || worded.reply?.trim() === ""} onClick={save}>{busy ? "Saving…" : worded.reply !== null ? "Save and send" : "Save"}</Button>
            <Button size="lg" variant="ghost" disabled={!!busy} onClick={() => setWorded(null)}>Back</Button>
          </div>
        </>
      ) : (
        <>
          <label className="flex flex-col gap-1.5 text-[15px] font-semibold">{canTeach ? "What should the bot say?" : "What is the answer?"}
            <Textarea className={cn(area, "font-normal")} value={short} onChange={(e) => setShort(e.target.value)} placeholder="A few words are fine. The bot words it nicely." /></label>
          {p.draft_by ? <p className="-mt-2 text-sm text-[#48605A]">Answer from {p.draft_by}.</p> : null}
          {canTeach && p.package_agent_id ? (
            <fieldset className="flex flex-wrap gap-x-5 text-[15px]"><legend className="font-semibold">Use this answer for</legend>
              {([[false, `${p.package} only`], [true, "All packages"]] as const).map(([v, label]) => (
                <label key={label} className="flex min-h-11 items-center gap-2"><input type="radio" name={`scope-${s.id}`} checked={every === v} onChange={() => setEvery(v)} className="h-5 w-5 accent-[#0E7C66]" />{label}</label>))}
            </fieldset>
          ) : null}
          <div className="flex flex-wrap gap-2.5">
            {canTeach ? <>
              {open ? <Button size="lg" className="h-auto min-h-11 whitespace-normal" disabled={!!busy || !short.trim()} onClick={() => word(true)}>{busy === "reply" ? "Writing…" : "Teach the bot and reply to the customer"}</Button> : null}
              <Button size="lg" variant={open ? "secondary" : "primary"} disabled={!!busy || !short.trim()} onClick={() => word(false)}>{busy === "teach" ? "Writing…" : open ? "Teach only" : "Teach the bot"}</Button>
            </> : <Button size="lg" disabled={!!busy || !short.trim()} onClick={hand}>{busy === "save" ? "Sending…" : "Send to the manager"}</Button>}
          </div>
          {canTeach && conv && !open ? <p className="text-sm text-[#48605A]">{CLOSED}</p> : null}
          <div className="-ml-4 flex flex-wrap items-center gap-1">
            {asking ? (
              <Select aria-label="Who knows this?" className="ml-4 w-auto" defaultValue="" disabled={!!busy} onChange={(e) => e.target.value && ask(e.target.value)}>
                <option value="" disabled>Who knows this?</option>{people.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</Select>
            ) : <Button size="lg" variant="ghost" disabled={!!busy} onClick={() => setAsking(true)}>I don&apos;t know, ask someone else</Button>}
            {canTeach ? <Button size="lg" variant="ghost" disabled={!!busy} onClick={skip}>Skip, not useful</Button> : null}
          </div>
        </>
      )}
      {err ? <p role="alert" className="text-sm font-semibold text-danger">{err}</p> : null}
    </section>
  );
}

/** A real mistake, with the correction already written and tried on the bot. */
function FixCard({ s, at, of, canTeach, onDone }: CardProps) {
  const p = s.payload;
  const [text, setText] = useState<string>(p.answer ?? "");
  const [editing, setEditing] = useState(!p.answer);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const changed = text.trim() !== String(p.answer ?? "").trim();
  async function decide(d: "approve" | "reject") {
    setBusy(d); setErr("");
    let updates: { id: string; answer: string }[] = [];
    if (d === "approve" && p.replaces?.length && p.fix_type !== "rule") {
      try { updates = (await callFunction<{ updates: Update[] }>("ai-orchestrator", { action: "word_answer", suggestion_id: s.id, short: text.trim() })).updates.map(({ id, answer }) => ({ id, answer })); }
      catch (e) { setBusy(""); return setErr(problem(e)); }
    }
    const { error } = await supabaseBrowser().rpc("rpc_decide_suggestion", { p_id: s.id, p_decision: d, p_payload: d === "approve" ? { answer: text.trim(), updates } : null });
    setBusy("");
    if (error) return setErr(problem(error));
    onDone(d === "approve" ? "Fixed. The bot uses it from now on." : "Noted: the bot was right.");
  }
  const label = p.fix_type === "rule" ? "The bot will follow this" : editing && !p.answer ? "What is right?" : "The bot will learn this";
  return (
    <section className={panel}>
      <Top at={at} of={of} word="Mistake" right={`Told ${count(p.times ?? 1, "customer", "customers")}`} />
      <h2 className={heading}>{s.title}</h2>
      <div className="flex flex-col gap-1.5"><p id={`fix-${s.id}`} className="text-[15px] font-semibold">{label}</p>
        {editing ? <Textarea aria-labelledby={`fix-${s.id}`} className={area} value={text} onChange={(e) => setText(e.target.value)} />
          : <p className="whitespace-pre-line rounded-xl border border-input px-4 py-3 text-base leading-6">{text}</p>}
        <p className="text-sm text-[#48605A]">{p.scope === "company" || !p.agent_id ? "For every assistant." : p.package ? `For ${p.package} only.` : ""}</p></div>
      <div className="flex flex-col gap-2"><p className="text-[15px] font-semibold">Same question, asked again</p>
        <div className="grid gap-2.5 md:grid-cols-2">
          <div className="rounded-[14px] bg-[#FDECEA] px-4 py-3"><p className="text-sm font-bold text-danger">Before</p><p className="mt-1 line-clamp-[8] whitespace-pre-line text-[15px] leading-[22px]">{String(p.before ?? p.wrong ?? "").replace(/\*/g, "")}</p></div>
          {p.after ? <div className="rounded-[14px] bg-[#E2F3ED] px-4 py-3"><p className="text-sm font-bold text-brand-darker">After the fix</p><p className="mt-1 line-clamp-[8] whitespace-pre-line text-[15px] leading-[22px]">{String(p.after).replace(/\*/g, "")}</p></div> : null}
        </div>
        {p.after_ok === false && !changed ? <p className="text-sm font-semibold text-warn-ink">With this wording the bot still got it wrong in the test. Change the wording first.</p> : null}
        {changed && p.answer ? <p className="text-sm text-[#48605A]">Your new wording has not been tested.</p> : null}
      </div>
      {canTeach ? <div className="flex flex-wrap gap-2.5">
        <Button size="lg" disabled={!!busy || !text.trim()} onClick={() => decide("approve")}>{busy === "approve" ? "Saving…" : "Fix it"}</Button>
        {!editing ? <Button size="lg" variant="secondary" disabled={!!busy} onClick={() => setEditing(true)}>Change the wording</Button> : null}
        <Button size="lg" variant="ghost" disabled={!!busy} onClick={() => decide("reject")}>The bot was right</Button>
      </div> : null}
      {err ? <p role="alert" className="text-sm font-semibold text-danger">{err}</p> : null}
    </section>
  );
}

/** A customer who still believes something wrong: check the message, then send it yourself. */
function TellCard({ s, at, of, conv, owner, onDone }: CardProps) {
  const [text, setText] = useState<string>(s.payload.draft ?? "");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const open = !!conv && canWrite(conv.last_inbound_at);
  const close = async (d: "approve" | "reject") => { const { error } = await supabaseBrowser().rpc("rpc_decide_suggestion", { p_id: s.id, p_decision: d }); if (error) throw error; };
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); setErr(""); try { await fn(); } catch (e) { setErr(problem(e)); } setBusy(""); };
  return (
    <section className={panel}>
      <Top at={at} of={of} word="Chat" right={owner} />
      <div><h2 className={heading}>{s.title}</h2><p className="mt-1.5 text-[15px] text-[#48605A]">The customer still believes this. Check the message, then send it.</p></div>
      <label className="flex flex-col gap-1.5 text-[15px] font-semibold">Message to {conv?.contact?.name || "the customer"}
        <Textarea className={cn(area, "min-h-[140px] font-normal")} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2.5">
        {open ? <Button size="lg" disabled={!!busy || !text.trim()} onClick={() => run("send", async () => {
          await callFunction("wa-send", { conversation_id: conversationOf(s), kind: "text", body: text.trim(), sender_type: "staff" });
          await close("approve").catch(() => {});
          onDone("Sent.");
        })}>{busy === "send" ? "Sending…" : "Send the correction"}</Button>
          : <Button size="lg" disabled={!!busy} onClick={() => run("done", async () => { await close("approve"); onDone("Marked as done."); })}>I told the customer</Button>}
        <Button size="lg" variant="ghost" disabled={!!busy} onClick={() => run("skip", async () => { await close("reject"); onDone("Closed without a message."); })}>No need</Button>
      </div>
      {!open ? <p className="text-sm text-[#48605A]">{CLOSED}</p> : null}
      {err ? <p role="alert" className="text-sm font-semibold text-danger">{err}</p> : null}
    </section>
  );
}

export function BotReview() {
  const me = useMe();
  const admin = isAdmin(me.role);
  const lead = me.role === "team_lead";
  const sb = supabaseBrowser();
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [past, setPast] = useState<ReviewItem[]>([]);
  const [convs, setConvs] = useState<Record<string, Conv>>({});
  const [people, setPeople] = useState<Person[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [night, setNight] = useState<{ report_date: string; phases: any } | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const [{ data, error }, { data: old }] = await Promise.all([
      sb.from("suggestions").select("*").eq("status", "pending").order("created_at", { ascending: true }),
      sb.from("suggestions").select("*").neq("status", "pending").gte("decided_at", new Date(Date.now() - 14 * 86400_000).toISOString()).order("decided_at", { ascending: false }).limit(40),
    ]);
    setFailed(!!error);
    if (error) return;
    const list = (data ?? []) as ReviewItem[];
    const ids = [...new Set(list.map(conversationOf).filter((x): x is string => !!x))];
    if (ids.length) {
      const { data: c } = await sb.from("conversations").select("id, needs_staff, last_inbound_at, contact:contacts(name)").in("id", ids);
      setConvs(Object.fromEntries(((c ?? []) as unknown as Conv[]).map((x) => [x.id, x])));
    }
    // What many customers asked comes first.
    list.sort((a, b) => Number(b.payload?.times ?? 1) - Number(a.payload?.times ?? 1));
    setItems(list);
    setPast(((old ?? []) as ReviewItem[]).filter((s) => s.kind !== "staff" || s.payload?.review));
  }, [sb]);
  useEffect(() => {
    load();
    sb.from("members").select("id, display_name, role").eq("status", "active").neq("role", "accounts").order("display_name").then(({ data }) => setPeople((data ?? []) as Person[]));
    sb.from("teams").select("id, name, team_members(member_id)").then(({ data }) => setTeams((data ?? []) as unknown as Team[]));
    if (admin || lead) sb.from("night_reports").select("report_date, phases").order("report_date", { ascending: false }).limit(1).maybeSingle().then(({ data }) => setNight(data as { report_date: string; phases: any } | null));
  }, [load, sb, admin, lead]);

  if (failed) return <Card className="p-5 text-sm">The list could not be loaded. <button type="button" className="font-semibold text-brand-darker" onClick={load}>Try again</button></Card>;
  if (!items) return <Card className="p-5"><Skeleton rows={6} /></Card>;

  const now = stepToShow(items, step);
  const of = (k: Step) => items.filter((s) => stepOf(s) === k);
  const steps = STEPS.filter((s) => (s.key !== "learned" && (s.key !== "fix" || admin || lead)) || of(s.key).length);
  const list = of(now);
  const cur = list.find((s) => s.id === picked) ?? list[0];
  const mine = (s: ReviewItem) => admin || (lead && !!s.team_id && me.team_ids.includes(s.team_id));
  const ownerOf = (s: ReviewItem) => {
    const t = teams.find((x) => x.id === s.team_id);
    if (!t) return null;
    const names = (t.team_members ?? []).map((m) => people.find((x) => x.id === m.member_id)?.display_name).filter(Boolean);
    return `${t.name} team${names.length && names.length <= 3 ? `: ${names.join(", ")}` : ""}`;
  };
  function done(message: string) {
    setMsg(message);
    // Stay on this step while it has something left; the next item opens by itself.
    setStep(now);
    setPicked(null);
    load();
    window.dispatchEvent(new Event("report-reviewed"));
  }
  async function decide(s: ReviewItem, d: "approve" | "reject" | "rollback", payload?: any) {
    const { error } = await sb.rpc("rpc_decide_suggestion", { p_id: s.id, p_decision: d, p_payload: payload ?? null });
    done(error ? problem(error) : d === "approve" ? "Approved. The bot uses it from now on." : d === "rollback" ? "Rolled back." : "Rejected.");
  }
  const audit = night?.phases?.audit?.counts;
  const props = cur ? { s: cur, at: list.indexOf(cur) + 1, of: list.length, conv: convs[conversationOf(cur) ?? ""], owner: ownerOf(cur), canTeach: mine(cur), people: people.filter((p) => p.id !== me.member_id), onDone: done } : null;
  const note = !cur ? null : now === "answer" ? <>{cur.payload.why}{convs[conversationOf(cur) ?? ""]?.needs_staff ? " The customer is still waiting." : ""}</> : cur.payload.why;
  return (
    <div className="flex flex-col gap-4 md:gap-5">
      {night && audit?.chats_audited ? <p className="text-[15px] text-body">{count(audit.chats_audited, "bot chat was", "bot chats were")} read for {fmtDate(night.report_date)}. {audit.mistakes === undefined ? "" : audit.mistakes ? `${count(audit.mistakes, "real mistake", "real mistakes")} found.` : "No real mistake found."}</p> : null}
      <nav aria-label="Steps" className="flex gap-1.5 overflow-x-auto rounded-[20px] bg-sidebar p-2 [scrollbar-width:none]">
        {steps.map((x) => { const n = of(x.key).length, on = x.key === now; return (
          <button key={x.key} type="button" aria-current={on ? "step" : undefined} onClick={() => { setStep(x.key); setPicked(null); setMsg(""); }}
            className={cn("min-h-[60px] flex-1 shrink-0 whitespace-nowrap rounded-[14px] px-3 py-2 text-left md:px-4", on ? "bg-white text-sidebar" : "text-sidebar-text hover:bg-sidebar-card")}>
            <span className="block text-[15px] font-bold md:text-[17px]">{x.label}</span><span className="block text-[13px] md:text-sm">{n ? count(n, x.one, x.many) : "Done"}</span></button>
        ); })}
      </nav>
      {msg ? <p role="status" className="rounded-xl bg-success-soft px-4 py-3 text-sm font-semibold text-success">{msg}</p> : null}

      {!cur || !props ? (
        <section className="rounded-[20px] bg-white px-6 py-12 text-center"><p className="text-xl font-bold">{items.length ? "Nothing left in this step." : "All done. Nothing needs you."}</p>
          <p className="mt-1 text-[15px] text-muted">New items arrive every morning at 6.</p></section>
      ) : now === "learned" ? (
        <Card>
          <CardHeader title={`New answers to approve (${list.length})`} description="Picked up from your staff's chats. The bot learns one only after you approve it." />
          <ul className="divide-y divide-line">{list.map((s) => <LearnedItem key={s.id} s={s} canDecide={mine(s)} onDecide={decide} />)}</ul>
        </Card>
      ) : (
        <>
          <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
            <ChatPeek s={cur} conv={props.conv} note={note} />
            {now === "answer" ? <AnswerCard key={cur.id} {...props} /> : now === "fix" ? <FixCard key={cur.id} {...props} /> : <TellCard key={cur.id} {...props} />}
          </div>
          {list.length > 1 ? (
            <section className="rounded-[20px] bg-white px-5 pb-2 pt-4 md:px-6"><h2 className="mb-2 text-[17px] font-bold">Next</h2>
              <ul>{list.filter((s) => s.id !== cur.id).map((s) => (
                <li key={s.id} className="border-t border-line"><button type="button" onClick={() => { setPicked(s.id); setStep(now); setMsg(""); window.scrollTo({ top: 0 }); }} className="flex min-h-14 w-full flex-wrap items-center justify-between gap-x-4 py-2.5 text-left">
                  <span className="min-w-0 text-[15px] font-semibold">{now === "answer" ? s.payload.question : s.title}</span><span className="text-sm text-muted">{s.payload.draft_by ? `Answer from ${s.payload.draft_by}` : s.payload.package ?? ""}</span></button></li>
              ))}</ul></section>
          ) : null}
        </>
      )}

      {past.length ? (
        <Card>
          <details className="group">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden"><span className="text-[15px] font-semibold">Decided in the last two weeks ({past.length})</span><span className="text-[13px] font-semibold text-brand-darker group-open:hidden">Show</span><span className="hidden text-[13px] font-semibold text-brand-darker group-open:inline">Hide</span></summary>
            <ul className="divide-y divide-line border-t border-line">{past.map((s) => <LearnedItem key={s.id} s={s} canDecide={admin && s.auto_applied} onDecide={decide} />)}</ul>
          </details>
        </Card>
      ) : null}
    </div>
  );
}
