// Customers' voice notes as text (OpenAI speech-to-text), so the bot can answer them and staff can read them.
import { getIntegration, getSecret } from "./integrations.ts";

const URL_ = "https://api.openai.com/v1/audio/transcriptions";
const MODELS = ["gpt-transcribe", "gpt-4o-transcribe"];
const MAX_BYTES = 20_000_000;

async function call(key: string, model: string, bytes: Uint8Array, mime: string): Promise<{ ok: boolean; status: number; text: string; error: string }> {
  const type = mime.split(";")[0].trim() || "audio/ogg";
  const ext = type.includes("mpeg") ? "mp3" : type.includes("mp4") || type.includes("aac") ? "m4a" : type.includes("wav") ? "wav" : "ogg";
  const form = new FormData();
  form.append("file", new Blob([bytes as BlobPart], { type }), `voice.${ext}`);
  form.append("model", model);
  const r = await fetch(URL_, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(25_000) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, text: String(j?.text ?? "").trim(), error: String(j?.error?.message ?? `HTTP ${r.status}`) };
}

async function run(key: string, bytes: Uint8Array, mime: string): Promise<string> {
  let last = "";
  for (const model of MODELS) {
    const r = await call(key, model, bytes, mime);
    if (r.ok) return r.text;
    last = r.error;
    if (![400, 403, 404].includes(r.status)) break; // only a model this key cannot use is worth another try
  }
  throw new Error(last);
}

/** The words of a voice note, or null when voice notes are not switched on or could not be read. */
export async function transcribeVoice(companyId: string, bytes: Uint8Array, mime: string): Promise<string | null> {
  try {
    if (!bytes.length || bytes.length > MAX_BYTES || (await getIntegration(companyId, "openai")).status !== "connected") return null;
    const key = await getSecret(companyId, "openai", "api_key");
    return key ? (await run(key, bytes, mime)) || null : null;
  } catch (e) {
    console.error("voice note not transcribed", (e as Error).message);
    return null;
  }
}

/** Connection test: a one-second tone goes through the same call as a real voice note. */
export async function testOpenAi(key: string): Promise<string> {
  const rate = 16_000, n = rate, wav = new DataView(new ArrayBuffer(44 + n * 2));
  const tag = (o: number, s: string) => [...s].forEach((c, i) => wav.setUint8(o + i, c.charCodeAt(0)));
  tag(0, "RIFF"); wav.setUint32(4, 36 + n * 2, true); tag(8, "WAVEfmt "); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
  wav.setUint32(24, rate, true); wav.setUint32(28, rate * 2, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); tag(36, "data"); wav.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) wav.setInt16(44 + i * 2, Math.sin(i / 12) * 4000, true);
  await run(key, new Uint8Array(wav.buffer), "audio/wav");
  return "OpenAI accepted a test recording. Voice notes will now be turned into text.";
}
