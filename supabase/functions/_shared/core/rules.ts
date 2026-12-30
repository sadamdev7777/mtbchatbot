// Pure business rules from the brief (section 5, 7, 9). Covered by Deno and Vitest tests.

export const MAX_ROWS = 8;

/** Who a message is from. The bot signs with its name only, like staff; it says it is an AI when asked (prompt rule 3). */
export function aiPrefix(staffName: string): string {
  return `*${staffName}*`;
}
export function staffPrefix(staffName: string): string {
  return `*${staffName}*`;
}
export function withPrefix(prefix: string, body: string): string {
  const trimmed = body.trim();
  if (trimmed.startsWith(prefix)) return trimmed;
  return `${prefix}\n${trimmed}`;
}

/** Rule 9: any list sent to or by the AI is capped at 8 rows. */
export function capRows<T>(rows: T[], max = MAX_ROWS): T[] {
  return rows.slice(0, max);
}

/** Most rows one lookup may hand to the model: a busy month of one package has about 20 dates. */
export const MAX_LOOKUP_ROWS = 40;

/**
 * What the model gets from a date search. For one package: every date of the month, so it can answer about any of them
 * (the customer is still shown at most MAX_ROWS). Over several packages only the first MAX_ROWS.
 */
export function rowsToLookAt<T extends { product_id: string }>(rows: T[]): T[] {
  return rows.slice(0, new Set(rows.map((r) => r.product_id)).size > 1 ? MAX_ROWS : MAX_LOOKUP_ROWS);
}

/** Indonesian words and other banned phrases from the MTB language style. */
export const INDONESIAN_WORDS = ["silakan", "bisa", "dapat", "sangat", "bapak", "ibu"];
export const WEATHER_WORDS = ["musim hujan", "hujan", "monsun", "musim tengkujuh", "cuaca buruk", "rainy season"];

/** Normal Malaysian Malay that contains a banned word ("tak dapat" = cannot). */
const MALAY_OK = [
  /(^|[^\p{L}])(tak|tidak|x|belum)\s+dapat(?=$|[^\p{L}])/gu,
  // "ibu" and "bapa" as a parent, not as a way to address the customer.
  /(^|[^\p{L}])(ibu\s+bapa|ibu\s+(mengandung|hamil)|(riba|pangkuan|seorang|bersama|dengan)\s+ibu)(?=$|[^\p{L}])/gu,
];

/** "dapat" is only Indonesian-sounding as "can" ("dapat memberikan", "kami dapat bantu"); as "get" it is everyday Malay. */
const DAPAT_AS_CAN = [
  /(^|[^\p{L}])dapat\s+((me(m|n|ng|ny)?|ber)\p{L}{3,}|di(?!skaun|nner|rham|sember|sney)\p{L}{3,})/u,
  /(?<!supaya\s)(?<![\p{L}])(kami|saya|kita)\s+dapat\s+(bantu|beri|buat|hantar|semak|sahkan|uruskan|terima)(?!\p{L})/u,
];

export function findBannedWords(text: string, words: string[]): string[] {
  let lower = text.toLowerCase();
  for (const re of MALAY_OK) lower = lower.replace(re, "$1 ");
  return words.filter((w) => w.toLowerCase() === "dapat" ? DAPAT_AS_CAN.some((re) => re.test(lower)) : new RegExp(`(^|[^\\p{L}])${escapeRegex(w.toLowerCase())}([^\\p{L}]|$)`, "u").test(lower));
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Rule 13: opt-out keywords and buttons. */
export function isOptOut(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = text.trim().toLowerCase();
  return t === "stop" || t === "berhenti" || t === "jangan hantar lagi" || t === "unsubscribe";
}

/** Customer asks us to delete their data (PDPA; the public data-deletion page tells them to send "PADAM DATA"). */
export function asksDataDeletion(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = text.trim().toLowerCase().replace(/[.!]+$/, "");
  return /^(padam|hapus|delete)( semua)? (data|my data|maklumat)( (saya|aku))?$/.test(t) || t === "delete my data";
}

/** Customer asks for a person ("orang" alone means "people" in Malay, so it needs "dengan"). */
export function asksForHuman(text: string): boolean {
  const t = text.toLowerCase();
  if (/\b(manusia|human|real person|live agent|customer service)\b/.test(t)) return true;
  if (/\b(cakap|bercakap|chat|sembang|hubungi|contact|call|telefon|panggil|nak|mahu|minta)\s+(dengan\s+|dgn\s+)?(staf|staff|admin|agent|ejen|cs|wakil)\b/.test(t)) return true;
  return /\b(dengan|dgn)\s+(orang|staf|staff|admin|ejen|agent)\b/.test(t);
}

/** Customer asks whether this is a bot. */
export function asksIfBot(text: string): boolean {
  return /\b(bot|robot|ai|auto ?reply|mesin)\b/i.test(text) && /(ke|kah|ka|ni|is this|\?)/i.test(text);
}

export function normalizePhone(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("0")) d = "6" + d; // Malaysian local format 01x → 601x
  return d;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
export interface RoutingRule {
  id: string;
  priority: number;
  type: "ad" | "keyword" | "ask" | "fallback";
  match: Record<string, unknown>;
  target_agent_id: string | null;
  target_team_id: string | null;
  enabled: boolean;
}

export type RouteDecision =
  | { kind: "agent"; agentId: string; ruleId: string; via: "ad" | "keyword" | "classifier" | "ask" }
  | { kind: "team"; teamId: string; ruleId: string; via: "ad" | "keyword" | "ask" | "fallback" | "classifier" }
  | { kind: "ask"; ruleId: string; text: string; buttons: { id: string; title: string }[] }
  | { kind: "none" };

export function matchKeyword(text: string, keywords: string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.some((k) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(k.toLowerCase())}([^\\p{L}\\p{N}]|$)`, "u").test(lower));
}

/**
 * Deterministic router: ad referral → keywords → (caller may classify) → ask → fallback.
 * `allowAsk` is false once the customer has already been asked.
 */
export function routeFirstMessage(
  rules: RoutingRule[],
  input: { text: string; referralSourceId?: string | null; buttonId?: string | null; allowAsk: boolean; skipKeywords?: boolean },
): RouteDecision {
  const sorted = rules.filter((r) => r.enabled).sort((a, b) => a.priority - b.priority);
  const target = (r: RoutingRule, via: "ad" | "keyword" | "fallback" | "ask"): RouteDecision | null => {
    if (r.target_agent_id) return { kind: "agent", agentId: r.target_agent_id, ruleId: r.id, via: via === "fallback" ? "keyword" : via } as RouteDecision;
    if (r.target_team_id) return { kind: "team", teamId: r.target_team_id, ruleId: r.id, via };
    return null;
  };
  if (input.buttonId) {
    for (const r of sorted.filter((r) => r.type === "ask")) {
      const answers = (r.match.answers ?? {}) as Record<string, { agent?: string; team?: string }>;
      const a = answers[input.buttonId];
      if (a?.agent) return { kind: "agent", agentId: a.agent, ruleId: r.id, via: "ask" };
      if (a?.team) return { kind: "team", teamId: a.team, ruleId: r.id, via: "ask" };
    }
  }
  if (input.referralSourceId) {
    for (const r of sorted.filter((r) => r.type === "ad")) {
      const ids = (r.match.source_ids ?? []) as string[];
      if (ids.includes(input.referralSourceId)) {
        const t = target(r, "ad");
        if (t) return t;
      }
    }
  }
  if (!input.skipKeywords) {
    for (const r of sorted.filter((r) => r.type === "keyword")) {
      if (matchKeyword(input.text, (r.match.keywords ?? []) as string[])) {
        const t = target(r, "keyword");
        if (t) return t;
      }
    }
  }
  if (input.allowAsk) {
    const ask = sorted.find((r) => r.type === "ask");
    if (ask) {
      return {
        kind: "ask",
        ruleId: ask.id,
        text: String(ask.match.text ?? "Assalamualaikum! Cik berminat destinasi mana?"),
        buttons: (ask.match.buttons ?? []) as { id: string; title: string }[],
      };
    }
  }
  const fb = sorted.find((r) => r.type === "fallback");
  if (fb) {
    const t = target(fb, "fallback");
    if (t) return t;
  }
  return { kind: "none" };
}

// ---------------------------------------------------------------------------
// Agent work mode
// ---------------------------------------------------------------------------
export type AgentMode = "follow_schedule" | "auto" | "assist" | "off";
export type EffectiveMode = "auto" | "assist" | "off";

export function effectiveMode(mode: AgentMode, inOfficeHours: boolean, opts: { spendCapReached?: boolean; claudeConnected?: boolean } = {}): EffectiveMode {
  if (opts.claudeConnected === false) return "off";
  if (mode === "off") return "off";
  let m: EffectiveMode = mode === "follow_schedule" ? (inOfficeHours ? "assist" : "auto") : mode;
  if (opts.spendCapReached && m === "auto") m = "assist";
  return m;
}

/** Why a chat waits for staff only because the office is open. When it closes the bot answers these itself. */
export const OFFICE_WAIT = "Reply needed: ";
export const STAFF_LATE = "Customer has waited";
export const waitsForOffice = (reason: string | null | undefined) => !!reason && (reason.startsWith(OFFICE_WAIT) || reason.startsWith(STAFF_LATE));

/** Staff were late in office hours, so the bot answers this chat until they step in (their reply ends it) or six hours have passed. */
export const botCovers = (since: string | null | undefined, now = Date.now()) => !!since && now - Date.parse(since) < 6 * 3600_000;

export type AgentStageMode = "close_sale" | "after_sales" | "none";
export function stageMode(stage: string): AgentStageMode {
  if (stage === "lead" || stage === "booking") return "close_sale";
  if (stage === "deposit" || stage === "full_payment") return "after_sales";
  return "none";
}

// ---------------------------------------------------------------------------
// Payment auto-verify (section 9)
// ---------------------------------------------------------------------------
export interface ReceiptFacts {
  amount: number | null;
  date: string | null; // YYYY-MM-DD
  reference: string | null;
  sender: string | null;
  editedSuspect: boolean;
  time?: string | null; // HH:MM or HH:MM:SS, Malaysian time as printed
}
export interface BankEmailFacts {
  amount: number | null;
  date: string | null;
  reference: string | null;
  senderName: string | null;
  fromAddress: string;
  time?: string | null; // HH:MM:SS, Malaysian time
  accountTail?: string | null; // last digits of the account the money went into
}
/** Maybank's "You've received money" email names no sender and no reference: then the exact time of the transfer is the proof. */
export const TIME_MATCH_MINUTES = 3;
export function sameMoment(receipt: ReceiptFacts, email: BankEmailFacts): boolean {
  if (!receipt.date || !receipt.time || !email.date || !email.time) return false;
  const at = (d: string, t: string) => Date.parse(`${d}T${t.length === 5 ? `${t}:00` : t}Z`);
  const diff = Math.abs(at(receipt.date, receipt.time) - at(email.date, email.time));
  return diff <= TIME_MATCH_MINUTES * 60_000; // NaN is false
}
export interface AutoVerifyResult {
  ok: boolean;
  checks: { amount: boolean; date: boolean; reference_or_name: boolean; trusted_sender: boolean; not_edited: boolean };
  reasons: string[];
}

function normName(s: string | null | undefined): string {
  return (s ?? "").toLowerCase().replace(/\b(bin|binti|bt|bte|a\/l|a\/p|puan|encik|cik|tuan)\b/g, " ").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
}

export function autoVerify(
  invoice: { amount: number; bookingRef: string; leadGuestName: string | null },
  receipt: ReceiptFacts,
  email: BankEmailFacts,
  trustedSenders: string[],
): AutoVerifyResult {
  const reasons: string[] = [];
  const amount = email.amount !== null && Math.abs(email.amount - invoice.amount) < 0.005 &&
    (receipt.amount === null || Math.abs(receipt.amount - invoice.amount) < 0.005);
  if (!amount) reasons.push(`Amount mismatch: invoice RM${invoice.amount.toFixed(2)}, bank RM${email.amount ?? "?"}, receipt RM${receipt.amount ?? "?"}`);
  let date = false;
  if (email.date && receipt.date) {
    const diff = Math.abs(Date.parse(email.date) - Date.parse(receipt.date)) / 86400000;
    date = diff <= 3;
  }
  if (!date) reasons.push("Bank email date is not within 3 days of the receipt");
  const ref = (email.reference ?? "").toUpperCase().replace(/\s/g, "");
  const refOk = !!invoice.bookingRef && ref.includes(invoice.bookingRef.toUpperCase().replace(/\s/g, ""));
  const nameOk = !!invoice.leadGuestName && !!email.senderName && normName(email.senderName) === normName(invoice.leadGuestName);
  const anonymous = !email.reference && !email.senderName;
  const reference_or_name = refOk || nameOk || (anonymous && sameMoment(receipt, email));
  if (!reference_or_name) reasons.push(anonymous ? "The time on the receipt and in the bank email are not the same" : "Reference does not contain the booking number and sender name does not match the lead guest");
  const trusted_sender = trustedSenders.map((s) => s.toLowerCase().trim()).includes(email.fromAddress.toLowerCase().trim());
  if (!trusted_sender) reasons.push(`Email sender ${email.fromAddress} is not a trusted address`);
  const not_edited = !receipt.editedSuspect;
  if (!not_edited) reasons.push("Receipt looks edited");
  return {
    ok: amount && date && reference_or_name && trusted_sender && not_edited,
    checks: { amount, date, reference_or_name, trusted_sender, not_edited },
    reasons,
  };
}

// ---------------------------------------------------------------------------
// Follow-up stop rules (7.6)
// ---------------------------------------------------------------------------
export interface FollowupContext {
  customerRepliedSinceScheduled: boolean;
  notInterested: boolean;
  templatesSent: number;
  maxTemplates: number;
  isTemplateStep: boolean;
  holderType: "ai" | "staff" | "none";
  quietHours: boolean;
  optedOut: boolean;
  isMarketing: boolean;
  windowOpen: boolean;
  isFreeStep: boolean;
}
export type FollowupVerdict = "send" | "wait_quiet" | "cancel_replied" | "cancel_not_interested" | "cancel_template_cap" |
  "remind_staff" | "cancel_opted_out" | "skip_window_closed";

export function followupVerdict(c: FollowupContext): FollowupVerdict {
  if (c.customerRepliedSinceScheduled) return "cancel_replied";
  if (c.notInterested) return "cancel_not_interested";
  if (c.optedOut && (c.isMarketing || c.isFreeStep)) return "cancel_opted_out";
  if (c.isTemplateStep && c.templatesSent >= c.maxTemplates) return "cancel_template_cap";
  if (c.holderType === "staff") return "remind_staff";
  if (c.isFreeStep && !c.windowOpen) return "skip_window_closed";
  if (c.quietHours) return "wait_quiet";
  return "send";
}

// ---------------------------------------------------------------------------
// Cost
// ---------------------------------------------------------------------------
// USD per million tokens (Anthropic first-party list prices, Nov 2026). Cache writes are 1.25x input
// (5-minute TTL). Override per company via settings.model_prices.
export const MODEL_PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export function runCostUsd(model: string, u: { input: number; output: number; cacheRead: number; cacheWrite: number }, hourWrite = 0): number {
  // Writes kept for an hour cost 2x input instead of 1.25x.
  const p = MODEL_PRICES[model] ?? MODEL_PRICES["claude-sonnet-5-5"];
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite + hourWrite * (2 * p.input - p.cacheWrite)) / 1_000_000;
}

/**
 * Lead temperature, decided by fixed rules from what the customer did (the AI only reports the signals):
 * NEW   an enquiry came in, the customer has not discussed it yet (even a form with every detail is NEW)
 * WARM  the customer chose a date and is talking to us, or asked at least WARM_QUESTIONS real questions about the trip
 * HOT   the customer wants to book (asked for the form, a seat or a quotation, gave booking details, asked how to pay, sent a receipt)
 * COLD  the customer said they are not going, or has been quiet for COLD_DAYS days
 * A date alone is not HOT: every website form carries one, and 71 of 79 "hot" chats had sent little more than that form.
 */
export type Temperature = "NEW" | "WARM" | "HOT" | "COLD";
export const WARM_QUESTIONS = 4;
export const TALKING_MESSAGES = 3;
export const COLD_DAYS = 3;
export const READY_SIGNALS: Record<string, string> = {
  chose_date: "Chose a date", asked_lock_seat: "Asked to lock a seat", asked_quotation: "Asked for a formal quotation",
  gave_booking_details: "Gave name, IC or email to book", asked_payment: "Asked how to pay", sent_receipt: "Sent a payment receipt",
};
export interface CustomerSignals { questions_so_far: number; ready_to_book: string | null; lost: string | null; detail: string }

/** The temperature the signals call for, with the reason staff see; null when it stays as it is. */
export function temperatureFrom(current: Temperature | null, s: CustomerSignals, questions: number, messages = 0): { name: Temperature; reason: string } | null {
  const detail = (s.detail ?? "").trim().slice(0, 120);
  const pick = (name: Temperature, reason: string) => (name === current ? null : { name, reason: detail && name !== "WARM" ? `${reason}: ${detail}` : reason });
  if (s.lost?.trim()) return pick("COLD", `Not going (${s.lost.trim().slice(0, 80)})`);
  if (s.ready_to_book && s.ready_to_book !== "chose_date" && READY_SIGNALS[s.ready_to_book]) return pick("HOT", READY_SIGNALS[s.ready_to_book]);
  if (current === "HOT") return null; // only a ready signal makes HOT; it cools with time, not with questions
  if (questions >= WARM_QUESTIONS) return current === "WARM" ? null : pick("WARM", `Asked ${questions} questions about the trip`);
  if (s.ready_to_book === "chose_date" && messages >= TALKING_MESSAGES) return current === "WARM" ? null : { name: "WARM", reason: detail ? `Chose a date: ${detail}` : "Chose a date" };
  if (current === null) return pick("NEW", "New enquiry");
  if (current === "COLD") return pick("NEW", "Wrote again after going quiet");
  return null;
}

/** A customer who has been quiet for COLD_DAYS days is COLD, whatever they were before (counted from their last message). */
export function decayTemperature<T extends Temperature>(current: T, lastInboundAt: Date | null, now: Date): Temperature {
  if (!lastInboundAt) return current;
  const days = (now.getTime() - lastInboundAt.getTime()) / 86400000;
  return days >= COLD_DAYS ? "COLD" : current;
}

/**
 * A WhatsApp Business "away" or "greeting" message set on the customer's own phone, not something
 * they typed. Answering it makes the bot talk to a machine.
 */
export function isAutoReply(text: string | null | undefined): boolean {
  const t = (text ?? "").toLowerCase();
  if (t.length < 25) return false;
  return /balasan automatik|auto[- ]?reply|automatic reply|mesej automatik|automated message/.test(t)
    || /(sedang |sekarang )?(tidak|tak|x) (online|dapat membalas|dapat dihubungi)|di luar waktu (kerja|pejabat|operasi)|outside (of )?(office|business|working) hours|currently (unavailable|away|offline)|out of (the )?office/.test(t)
      && /akan (balas|membalas|reply|hubungi)|will (reply|respond|get back)|secepat mungkin|as soon as/.test(t);
}
