import { assert, assertEquals } from "@std/assert";
import { db } from "../_shared/db.ts";
import { COMPANY, ensureFunctionsServer, testOpts } from "../_shared/testing.ts";
import { contextFor, phaseForHour, reportWindow, runPhase } from "./phases.ts";

Deno.test("phase schedule and report window (MYT)", () => {
  assertEquals(phaseForHour(0), "audit");
  assertEquals(phaseForHour(6), "report");
  assertEquals(phaseForHour(7), null);
  const w = reportWindow(new Date("2026-11-18T00:05:00+08:00"));
  assertEquals(w.date, "2026-11-17");
  assertEquals(w.from, new Date("2026-11-17T00:00:00+08:00").toISOString());
});

Deno.test("night job: audit reads the bot chats, staff style applied directly, report written and sent", testOpts, async () => {
  await ensureFunctionsServer();
  await db().from("templates").update({ status: "APPROVED" }).eq("company_id", COMPANY).eq("name", "laporan_pagi_v1");
  // start from the seeded style guide (earlier runs may have taught the same rule already)
  const { data: seedStyle } = await db().from("knowledge_docs").select("id").eq("company_id", COMPANY).eq("scope", "company").eq("section", "language_style").neq("source", "night_job").order("version").limit(1).single();
  await db().rpc("activate_knowledge", { p_doc: seedStyle!.id, p_member: null });
  const now = new Date(Date.now() + 86400000);
  const ctx = await contextFor(COMPANY, new Date(new Date(now).toISOString().slice(0, 10) + "T00:30:00+08:00"));
  // a bot chat and a staff chat inside the window
  const { data: conv } = await db().from("conversations").select("id").eq("id", "70000000-0000-0000-0000-000000000001").single();
  const inWindow = new Date(Date.parse(ctx.from) + 3600_000).toISOString();
  await db().from("messages").insert([
    { company_id: COMPANY, conversation_id: conv!.id, direction: "out", sender_type: "ai", type: "text", status: "sent", body: "*Farah*\nTarikh 12 Mac RM1,649 seorang.", created_at: inWindow },
    { company_id: COMPANY, conversation_id: "70000000-0000-0000-0000-000000000002", direction: "out", sender_type: "staff", type: "text", status: "sent", body: "*Aqil*\nBaik encik, saya semak dulu ya.", created_at: inWindow },
    { company_id: COMPANY, conversation_id: "70000000-0000-0000-0000-000000000002", direction: "out", sender_type: "staff", type: "text", status: "sent", body: "*Aqil*\nNanti saya hantar link ya", created_at: inWindow },
  ]);
  const a = await runPhase(ctx, "audit") as any;
  assert(a.ok);
  assert(a.counts.chats_audited >= 1);
  const s = await runPhase(ctx, "staff_style") as any;
  assertEquals(s.applied, true);
  const { data: style } = await db().from("knowledge_docs").select("source, content").eq("company_id", COMPANY).eq("section", "language_style").eq("status", "active").single();
  assertEquals(style!.source, "night_job");
  for (const p of ["deposit_compare", "proposals", "staff_audit", "test_changes", "report"] as const) assert((await runPhase(ctx, p) as any).ok, p);
  const { data: rep } = await db().from("night_reports").select("status, body, phases").eq("id", ctx.reportId).single();
  assertEquals(rep!.status, "sent");
  assert(rep!.body!.includes("bot chats audited"));
  assertEquals(Object.keys(rep!.phases).length, 7);
});

Deno.test("the trainer does not propose a question the bot already has", async () => {
  const { sameQuestion } = await import("./phases.ts");
  if (!sameQuestion("Berapa kg bagasi?", "berapa KG bagasi")) throw new Error("exact short question should match");
  if (!sameQuestion("Berapa kilogram bagasi yang dibenarkan untuk penerbangan Batik Air ke Kunming?", "Untuk penerbangan Batik Air ke Kunming, berapa kilogram bagasi yang dibenarkan?")) throw new Error("reworded question should match");
  if (sameQuestion("Berapa kg bagasi?", "Hotel berapa bintang?")) throw new Error("different questions must not match");
});

Deno.test("bot review: a quote must exist in the chat, and the excerpt marks it", async () => {
  const { excerpt, findLine, forbiddenTopic } = await import("./review.ts");
  const m = (direction: string, body: string, sender_type = direction === "in" ? "customer" : "ai", type = "text") => ({ direction, sender_type, body, status: "read", error_code: null, created_at: "", type });
  const chat = [m("in", "Salam"), m("out", "*Qaseh*\nWaalaikumsalam cik."), m("in", "MH66 dari KLIA Terminal 1 ke KLIA2?"), m("out", "Tool: search_products", "ai", "tool"), m("out", "*Qaseh*\nTrip ni berlepas dari KLIA2, bukan Kota Kinabalu."), m("in", "ok")];
  assertEquals(findLine(chat, "Trip ni berlepas dari KLIA2", "bot"), 4);
  assertEquals(findLine(chat, "Trip ni berlepas dari Subang", "bot"), -1);
  assertEquals(findLine(chat, "", "bot"), -1);
  assertEquals(excerpt(chat, 4), [{ who: "customer", text: "Salam" }, { who: "bot", text: "Waalaikumsalam cik." }, { who: "customer", text: "MH66 dari KLIA Terminal 1 ke KLIA2?" }, { who: "bot", text: "Trip ni berlepas dari KLIA2, bukan Kota Kinabalu.", mark: true }, { who: "customer", text: "ok" }]);
  assert(forbiddenTopic("Ada wabak ke kat sana?"));
  assert(!forbiddenTopic("Vietnam bulan September sejuk tak?"));
});
