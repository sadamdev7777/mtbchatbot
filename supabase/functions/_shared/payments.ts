// Payment verification (section 9): receipt reading, bank email parsing, auto-verify, verify/reject.
import { autoVerify, type BankEmailFacts, type ReceiptFacts, sameMoment } from "./core/rules.ts";
import { mustPayInFull } from "./core/deposit.ts";
import { receiptProblems, recheckDue } from "./core/receipt.ts";
import type { PassportRead } from "./core/passport.ts";
import { db } from "./db.ts";
import { savePassports } from "./passports.ts";
import { bookingNow } from "./jobs/crm-bookings.ts";
import { sendViaGateway } from "./functions.ts";
import { getIntegration } from "./integrations.ts";
import { onPaymentRecorded } from "./ai/lifecycle.ts";
import { jsonOf, modelFor } from "./ai/model.ts";
import { addClaudeSpend, modelName } from "./ai/orchestrator.ts";
import { bankProviderFor, type RawBankEmail } from "./providers/others.ts";
import { travelBoostFor } from "./providers/travelboost.ts";

const b64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export interface ReceiptRead extends ReceiptFacts { is_receipt: boolean; bank: string | null; recipient?: string | null; recipient_account?: string | null; edited_reasons: string[]; opinion: string; /** passport photo pages on the file */ passports?: PassportRead[] }

/** Parse "RM 1,200.50" / "MYR600" style amounts. */
export function parseAmount(text: string): number | null {
  const m = text.match(/(?:RM|MYR)\s?([\d,]+(?:\.\d{1,2})?)/i);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

/** Mock receipt reader: reads the caption (e.g. "Resit RM600 ref MTB-10234"). */
function mockReceipt(caption: string, fallbackAmount: number | null): ReceiptRead {
  const amount = parseAmount(caption) ?? fallbackAmount;
  return {
    is_receipt: true, amount, date: new Date().toISOString().slice(0, 10), reference: caption.match(/MTB-\d+/i)?.[0] ?? null,
    sender: caption.match(/(?:dari|from)\s+([A-Za-z ]+)/i)?.[1]?.trim() ?? null, bank: "Maybank", editedSuspect: /edit|palsu|fake/i.test(caption),
    edited_reasons: /edit|palsu|fake/i.test(caption) ? ["Caption suggests the image was edited"] : [], opinion: "Mock reading from the caption; check the image yourself.",
  };
}

export async function readReceipt(companyId: string, mediaPath: string, mime: string, caption: string, fallbackAmount: number | null): Promise<ReceiptRead> {
  const model = await modelFor(companyId);
  if (!model || model.mode === "mock") return mockReceipt(caption, fallbackAmount);
  const { data: file } = await db().storage.from("media").download(mediaPath);
  if (!file) throw new Error("receipt file missing");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const block = mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64(bytes) } }
    : { type: "image", source: { type: "base64", media_type: mime, data: b64(bytes) } };
  const { data: co } = await db().from("companies").select("settings").eq("id", companyId).single();
  const res = await model.call({
    purpose: "receipt", model: modelName(co?.settings ?? {}, "chat"), maxTokens: 2000, effort: "medium",
    system: [{ type: "text", text: "You read Malaysian bank transfer receipts (DuitNow, IBG, JomPAY, online banking screenshots). Extract facts exactly as shown. Flag signs of editing: inconsistent fonts, misaligned or differently sized digits, amounts that don't match elsewhere on the receipt, missing transaction IDs. The file can also be a copy of one or more passports (photo page) or Malaysian identity cards (MyKad, MyKid: the front side with the name): then is_receipt is false and passports has one entry per person shown. Leave out the back of a card. Give only the type, the name and a passport's expiry date; never write a passport number, IC number, address or date of birth in any field. JSON only." }],
    messages: [{ role: "user", content: [block as never, { type: "text", text: `Customer caption: ${caption || "(none)"}` }] }],
    jsonSchema: { type: "object", additionalProperties: false, required: ["is_receipt", "amount", "date", "time", "reference", "sender", "bank", "recipient", "recipient_account", "edited_suspect", "edited_reasons", "opinion", "passports"], properties: {
      passports: { type: "array", description: "Empty unless the file shows a passport photo page or the front of an identity card", items: { type: "object", additionalProperties: false, required: ["type", "name", "expires_on", "readable"], properties: {
        type: { type: "string", enum: ["passport", "ic"] },
        name: { type: ["string", "null"], description: "Full name as printed" }, expires_on: { type: ["string", "null"], description: "Passport only: date of expiry, YYYY-MM-DD" }, readable: { type: "boolean", description: "false when the page is cut off, blurred or too dark to read the name and number (and a passport's expiry date)" } } } },
      is_receipt: { type: "boolean" }, amount: { type: ["number", "null"] }, date: { type: ["string", "null"], description: "YYYY-MM-DD" }, time: { type: ["string", "null"], description: "Time of the transfer as printed, 24-hour HH:MM or HH:MM:SS. null when not shown" }, reference: { type: ["string", "null"] },
      sender: { type: ["string", "null"] }, bank: { type: ["string", "null"] }, recipient: { type: ["string", "null"], description: "Who received the money" }, recipient_account: { type: ["string", "null"], description: "The receiving account number exactly as shown, also when partly hidden" }, edited_suspect: { type: "boolean" }, edited_reasons: { type: "array", items: { type: "string" } }, opinion: { type: "string" } } },
  });
  await addClaudeSpend(companyId, res.costUsd);
  await db().from("ai_runs").insert({ company_id: companyId, purpose: "receipt", model: res.model, input_tokens: res.usage.input, output_tokens: res.usage.output, cost: res.costUsd, decision: "none" });
  const j = jsonOf<any>(res.content) ?? {};
  return { is_receipt: !!j.is_receipt, amount: j.amount ?? null, date: j.date ?? null, time: /^\d{2}:\d{2}(:\d{2})?$/.test(j.time ?? "") ? j.time : null, reference: j.reference ?? null, sender: j.sender ?? null, bank: j.bank ?? null, recipient: j.recipient ?? null, recipient_account: j.recipient_account ?? null,
    editedSuspect: !!j.edited_suspect, edited_reasons: j.edited_reasons ?? [], opinion: j.opinion ?? "",
    passports: (Array.isArray(j.passports) ? j.passports : []).slice(0, 20).map((p: any) => ({ type: p.type === "ic" ? "ic" as const : "passport" as const, name: p.name ? String(p.name).slice(0, 120) : null, expires_on: /^\d{4}-\d{2}-\d{2}$/.test(p.expires_on ?? "") ? p.expires_on : null, readable: !!p.readable })) };
}

/** Bank notification email → facts (Maybank/CIMB/RHB/Public Bank style alerts). */
export function parseBankEmail(e: RawBankEmail): BankEmailFacts {
  const t = `${e.subject}\n${e.text}`;
  // Maybank: "You have received RM 100.00 in your account ***1234 on 1 Jan 2026 10:00:00."
  const mb = t.match(/\bon (\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4}) (\d{2}:\d{2}:\d{2})/);
  const month = mb ? "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(mb[2].toLowerCase()) / 3 + 1 : 0;
  const date = mb && Number.isInteger(month) && month > 0 ? `${mb[3]}-${String(month).padStart(2, "0")}-${mb[1].padStart(2, "0")}` : t.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? (() => {
    const m = t.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : e.received_at.slice(0, 10);
  })();
  return {
    amount: parseAmount(t), date,
    reference: t.match(/(?:reference|ref(?:erence)?\s*(?:no\.?)?|recipient reference|payment details|keterangan)\s*[:\-]\s*([^\n]+)/i)?.[1]?.trim() ?? null,
    senderName: t.match(/(?:from|sender|daripada|pengirim|payer)(?:\s*name)?\s*[:\-]\s*([^\n]+?)(?:\s{2,}|\n|$)/i)?.[1]?.trim() ?? null,
    fromAddress: e.from, time: mb?.[4] ?? null, accountTail: t.match(/account \*+(\d{3,})/i)?.[1] ?? null,
  };
}

/** A customer sent an image/PDF where a payment can be expected → read it and open a verification for the accounts team. */
/** Reads a picture or file sent after a booking: a receipt goes to the payment check, passport copies are counted. */
export async function receiptFromMessage(messageId: string): Promise<string | null> {
  try { return await readDocument(messageId); } finally {
    // The reply waits for this mark (passports.ts), also when nothing was found or the reading failed.
    const { data: m } = await db().from("messages").select("meta").eq("id", messageId).maybeSingle();
    if (m) await db().from("messages").update({ meta: { ...(m.meta ?? {}), doc_read: true } }).eq("id", messageId);
  }
}

async function readDocument(messageId: string): Promise<string | null> {
  const { data: m } = await db().from("messages").select("id, company_id, conversation_id, media_path, media_mime, body").eq("id", messageId).single();
  if (!m?.media_path) return null;
  const { data: conv } = await db().from("conversations").select("id, company_id, contact_id, booking_ref, stage, not_customer, contact:contacts(wa_id, name)").eq("id", m.conversation_id).single();
  if (!conv || conv.not_customer) return null;
  const { data: seen } = await db().from("payment_verifications").select("id").eq("message_id", m.id).limit(1);
  if (seen?.length) return null;
  if (!conv.booking_ref) {
    // No booking known yet: only read pictures after the customer got a booking form or an invoice.
    const { count } = await db().from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conv.id).eq("direction", "out").eq("is_internal_note", false)
      .like("body", "%app.travelcrm.co/%").gte("created_at", new Date(Date.now() - 21 * 86400_000).toISOString());
    if (!count) return null;
  }
  const tb = await travelBoostFor(conv.company_id);
  const booking = conv.booking_ref ? await tb.getBooking(conv.booking_ref).catch(() => null) : null;
  const invoice = booking ? await tb.getInvoice(booking.invoice_id).catch(() => null) : null;
  let expected = invoice ? (invoice.paid < invoice.deposit_amount ? invoice.deposit_amount - invoice.paid : invoice.balance) : null;
  const r = await readReceipt(conv.company_id, m.media_path, m.media_mime ?? "image/jpeg", m.body ?? "", expected);
  if (r.passports?.length) { await savePassports(conv, m.id, r.passports); return null; }
  if (!r.is_receipt) return null;
  const contact = conv.contact as unknown as { wa_id: string; name: string | null } | null;
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const crm = !booking && contact ? await bookingNow(conv.company_id, conv.id, contact.wa_id).catch((e) => { console.error("receipt booking", (e as Error).message); return null; }) : null;
  if (crm && ["lock_seat", "unpaid_deposit"].includes(crm.status) && crm.departure_date && !mustPayInFull(crm.departure_date, today) && crm.package_id && crm.pax) {
    const per = (await tb.searchProducts({ product_ids: [String(crm.package_id)], limit: 1 })).rows[0]?.deposit;
    if (per) expected = per * crm.pax;
  }
  const ref = crm?.code ?? conv.booking_ref ?? null;
  const [{ data: earlier }, { data: co }] = await Promise.all([
    db().from("payment_verifications").select("booking_ref, receipt_amount, receipt_date, receipt_reference, receipt_sender").eq("company_id", conv.company_id).neq("status", "asked_customer").order("created_at", { ascending: false }).limit(2000),
    db().from("companies").select("settings").eq("id", conv.company_id).single(),
  ]);
  const mismatches = receiptProblems(r, { expected, account: co?.settings?.bank_account?.number ?? null, bookedOn: crm?.created_at?.slice(0, 10) ?? null, today, earlier: earlier ?? [] });
  if (!ref) mismatches.push("No booking found for this phone number");
  const { data: pv, error } = await db().from("payment_verifications").insert({
    company_id: conv.company_id, conversation_id: conv.id, contact_id: conv.contact_id, message_id: m.id, booking_ref: ref,
    invoice_id: invoice?.id ?? booking?.invoice_id ?? null, invoice_amount: expected, lead_guest_name: booking?.lead_name ?? crm?.customer_name ?? null,
    receipt_media_path: m.media_path, receipt_amount: r.amount, receipt_date: r.date, receipt_reference: r.reference, receipt_sender: r.sender,
    edited_suspect: r.editedSuspect, ai_opinion: r.opinion, match: { mismatches, receipt_time: r.time ?? null }, reason: mismatches.join(". ") || null,
  }).select("id").single();
  if (error) throw new Error(error.message);
  await db().rpc("add_system_event", { p_conv: conv.id, p_body: `Receipt received · RM${r.amount ?? "?"}${mismatches.length ? ` · check: ${mismatches[0]}` : ""} · waiting for the bank check`, p_meta: { kind: "payment", verification_id: pv!.id } });
  // The bank inbox is opened now, because a receipt came in; followup-runner looks again a little later if the email is late.
  await fetchBankEmails(conv.company_id).catch((e) => console.error("bank inbox", (e as Error).message));
  const ok = await tryAutoVerify(pv!.id);
  if (!ok) {
    const { data: accounts } = await db().from("members").select("id").eq("company_id", conv.company_id).in("role", ["owner", "accounts"]).eq("status", "active");
    for (const a of accounts ?? []) await db().rpc("notify_member", { p_member: a.id, p_event: "receipt_review", p_title: mismatches.length ? "A receipt has a problem" : "A receipt to check", p_body: `${contact?.name ?? ref ?? "Customer"} · RM${r.amount ?? "?"}${mismatches.length ? ` · ${mismatches[0]}` : ""}`, p_link: "/payments" });
  }
  return pv!.id;
}

/** Match a pending verification with stored bank emails. Auto-verifies only when every rule holds. */
export async function tryAutoVerify(verificationId: string): Promise<boolean> {
  const { data: pv } = await db().from("payment_verifications").select("*").eq("id", verificationId).single();
  if (!pv || pv.status !== "pending") return false;
  // What must be in the bank is what the receipt says. Less than the deposit is already a problem, so it never gets here.
  const due = pv.receipt_amount ?? pv.invoice_amount;
  if (due === null) return false;
  // A receipt with a problem (used before, other account, no booking…) is always for a person.
  if ((pv.match as { mismatches?: string[] } | null)?.mismatches?.length) return false;
  const integ = await getIntegration(pv.company_id, "bank_email");
  const trusted = String(integ.config.trusted_senders ?? Deno.env.get("MOCK_TRUSTED_BANK_SENDER") ?? "alerts@maybank.com.my").split(",").map((s) => s.trim()).filter(Boolean);
  const { data: emails } = await db().from("bank_emails").select("*").eq("company_id", pv.company_id).is("matched_verification_id", null).order("received_at", { ascending: false }).limit(200);
  const receipt: ReceiptFacts = { amount: pv.receipt_amount, date: pv.receipt_date, reference: pv.receipt_reference, sender: pv.receipt_sender, editedSuspect: pv.edited_suspect, time: pv.match?.receipt_time ?? null };
  const { data: co } = await db().from("companies").select("settings").eq("id", pv.company_id).single();
  const account = String(co?.settings?.bank_account?.number ?? "").replace(/\D/g, "");
  let best: { email: any; result: ReturnType<typeof autoVerify> } | null = null;
  for (const e of emails ?? []) {
    const facts = e.parsed as BankEmailFacts;
    if (facts.accountTail && account && !account.endsWith(facts.accountTail)) continue; // money into another account of the company
    if (facts.amount === null || Math.abs(facts.amount - Number(due)) > 0.005) continue;
    const result = autoVerify({ amount: Number(due), bookingRef: pv.booking_ref ?? "", leadGuestName: pv.lead_guest_name }, receipt, facts, trusted);
    if (!best || Object.values(result.checks).filter(Boolean).length > Object.values(best.result.checks).filter(Boolean).length) best = { email: e, result };
    if (result.ok) break;
  }
  if (!best) return false;
  // Two transfers of the same amount in the same minutes: nobody can tell which one is this customer's.
  if (best.result.ok && !best.email.parsed.reference && !best.email.parsed.senderName) {
    const same = (emails ?? []).filter((e) => (e.parsed as BankEmailFacts).amount === best!.email.parsed.amount && sameMoment(receipt, e.parsed as BankEmailFacts));
    if (same.length > 1) { best.result.ok = false; best.result.reasons.push(`${same.length} transfers of the same amount came in at that time`); }
  }
  await db().from("payment_verifications").update({ bank_email: best.email.parsed, match: { ...pv.match, checks: best.result.checks, reasons: best.result.reasons },
    reason: best.result.ok ? null : best.result.reasons.join("; ") }).eq("id", pv.id);
  if (!best.result.ok) return false;
  await db().from("bank_emails").update({ matched_verification_id: pv.id }).eq("id", best.email.id);
  await verifyPayment(pv.id, null, "auto_verified");
  return true;
}

/** Verification side effects: TravelBoost payment, stage switch (agent → after-sales), official receipt, event. */
export async function verifyPayment(verificationId: string, memberId: string | null, status: "verified" | "auto_verified" = "verified") {
  const { data: pv } = await db().from("payment_verifications").select("*").eq("id", verificationId).single();
  if (!pv || !["pending", "asked_customer"].includes(pv.status)) throw new Error("not_pending");
  const amount = Number(pv.receipt_amount ?? pv.invoice_amount);
  const tb = await travelBoostFor(pv.company_id);
  const invoice = pv.invoice_id ? await tb.recordPayment(pv.invoice_id, { amount, paid_at: new Date().toISOString(), reference: pv.receipt_reference ?? pv.id, method: "bank_transfer" }) : null;
  await db().from("payment_verifications").update({ status, verified_by: memberId, verified_at: new Date().toISOString() }).eq("id", pv.id);
  const booking = pv.booking_ref ? await tb.getBooking(pv.booking_ref) : null;
  // TravelCRM keeps the payments: staff record it there, and the customer is thanked once TravelCRM approves it
  // (jobs/crm-bookings.ts). Saying "paid" here would call every deposit a full payment.
  if (pv.conversation_id && !invoice) {
    await db().rpc("add_system_event", { p_conv: pv.conversation_id, p_body: `RM${amount.toLocaleString("en-MY")} is in the bank · record it in TravelCRM${pv.booking_ref ? ` for ${pv.booking_ref}` : ""}`, p_meta: { kind: "payment", verification_id: pv.id } });
  } else if (pv.conversation_id) {
    await onPaymentRecorded(pv.conversation_id, { bookingId: pv.booking_ref, paid: invoice?.paid ?? amount, balance: invoice?.balance ?? 0, amount, startDate: booking?.start_date ?? null });
    const due = invoice?.due_date ? new Date(invoice.due_date).toLocaleDateString("ms-MY", { day: "numeric", month: "long", year: "numeric" }) : null;
    const body = `Terima kasih cik. Bayaran RM${amount.toLocaleString("en-MY", { minimumFractionDigits: 2 })} untuk tempahan ${pv.booking_ref} telah disahkan pada ${new Date().toLocaleDateString("ms-MY", { day: "numeric", month: "long", year: "numeric" })}.` +
      (invoice && invoice.balance > 0 ? ` Baki RM${invoice.balance.toLocaleString("en-MY", { minimumFractionDigits: 2 })}${due ? ` perlu dijelaskan sebelum ${due}` : ""}.` : " Tempahan cik telah dibayar penuh.") +
      " Ada apa-apa lagi yang kami boleh bantu?";
    await sendViaGateway({ conversation_id: pv.conversation_id, kind: "text", sender_type: "system", purpose: "system", body });
  }
  await db().from("events").insert({ company_id: pv.company_id, actor_type: memberId ? "staff" : "ai", actor_member_id: memberId, action: status === "auto_verified" ? "payment_auto_verified" : "payment_verified",
    entity: "payment_verifications", entity_id: pv.id, after: { booking_ref: pv.booking_ref, amount, invoice_balance: invoice?.balance ?? null } });
  // Nobody pressed a button, so tell the people who record it in TravelCRM.
  if (status === "auto_verified" && !invoice) {
    const { data: accounts } = await db().from("members").select("id").eq("company_id", pv.company_id).in("role", ["owner", "accounts"]).eq("status", "active");
    for (const a of accounts ?? []) await db().rpc("notify_member", { p_member: a.id, p_event: "receipt_review", p_title: "Money is in the bank", p_body: `RM${amount.toLocaleString("en-MY")}${pv.booking_ref ? ` · ${pv.booking_ref}` : ""} · record it in TravelCRM`, p_link: "/payments" });
  }
}

export async function rejectPayment(verificationId: string, memberId: string, decision: "rejected" | "asked_customer", note: string) {
  const { data: pv } = await db().from("payment_verifications").select("*").eq("id", verificationId).single();
  if (!pv) throw new Error("not_found");
  await db().from("payment_verifications").update({ status: decision, verified_by: memberId, verified_at: new Date().toISOString(), reason: note || pv.reason }).eq("id", pv.id);
  if (pv.conversation_id) {
    const body = decision === "asked_customer"
      ? `Terima kasih cik. Untuk sahkan bayaran${pv.booking_ref ? ` ${pv.booking_ref}` : ""}, boleh cik hantar semula resit yang jelas${note ? ` (${note})` : ""}? Pastikan jumlah, tarikh dan nombor rujukan kelihatan.`
      : `Maaf cik, kami belum dapat mengesahkan resit ini${note ? `: ${note}` : ""}. Staf kami akan menghubungi cik.`;
    await sendViaGateway({ conversation_id: pv.conversation_id, kind: "text", sender_type: "system", purpose: "system", body });
    if (decision === "rejected") await db().rpc("set_needs_staff", { p_conv: pv.conversation_id, p_reason: `Receipt rejected by accounts: ${note || "see payment verification"}` });
  }
  await db().from("events").insert({ company_id: pv.company_id, actor_member_id: memberId, action: `payment_${decision}`, entity: "payment_verifications", entity_id: pv.id, after: { note } });
}

/** IMAP (or mock) poll: store new bank emails exactly once, then try to match pending receipts. */
/** Opens the bank inbox once and stores new bank emails. Does nothing when no inbox is connected. */
async function fetchBankEmails(companyId: string): Promise<{ fetched: number; stored: number }> {
  const provider = await bankProviderFor(companyId);
  if (!provider) return { fetched: 0, stored: 0 };
  const emails = await provider.fetchSince(new Date(Date.now() - 4 * 86400000));
  let stored = 0;
  for (const e of emails) {
    const { error } = await db().from("bank_emails").insert({ company_id: companyId, raw_id: e.raw_id, from_address: e.from, subject: e.subject, received_at: e.received_at, parsed: parseBankEmail(e) });
    if (!error) stored++;
  }
  await db().from("integrations").update({ last_synced_at: new Date().toISOString() }).eq("company_id", companyId).eq("key", "bank_email");
  return { fetched: emails.length, stored };
}

export async function pollBankEmails(companyId: string): Promise<{ fetched: number; stored: number; verified: number }> {
  const got = await fetchBankEmails(companyId);
  let verified = 0;
  const { data: pending } = await db().from("payment_verifications").select("id").eq("company_id", companyId).eq("status", "pending");
  for (const p of pending ?? []) if (await tryAutoVerify(p.id)) verified++;
  return { ...got, verified };
}

/** Every minute, database only: the inbox is opened again just for receipts that came in 5, 30 or 120 minutes ago. */
export async function recheckReceipts(now = new Date()): Promise<number> {
  const { data } = await db().from("payment_verifications").select("company_id, created_at").eq("status", "pending").gte("created_at", new Date(now.getTime() - 121 * 60_000).toISOString());
  const companies = new Set((data ?? []).filter((p) => recheckDue(p.created_at, now)).map((p) => p.company_id as string));
  for (const id of companies) await pollBankEmails(id);
  return companies.size;
}
