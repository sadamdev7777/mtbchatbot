// "Test connection" for each integration; a feature turns automatic only after its test passes.
import webpush from "web-push";
import { db } from "../_shared/db.ts";
import { META_GRAPH_VERSION, MOCK_PROVIDERS, REAL_PROVIDERS } from "../_shared/env.ts";
import { getCaller, handle, HttpError, json, requireRole } from "../_shared/http.ts";
import { getIntegration, getSecret, type IntegrationKey, realAllowed } from "../_shared/integrations.ts";
import { testClaude } from "../_shared/providers/claude.ts";
import { testOpenAi } from "../_shared/transcribe.ts";
import { RealMeta } from "../_shared/providers/meta.ts";
import { completeEmbeddedSignup, discoverWhatsApp, newPin } from "../_shared/providers/meta-signup.ts";
import { listAds, realBankFor, testHrBoost, testMetaAds, testSmtp } from "../_shared/providers/others.ts";
import { realTravelBoostFor } from "../_shared/providers/travelboost.ts";
import { DEFAULT_TRAVELCRM_URL, TravelCrmSource } from "../_shared/providers/travelcrm.ts";
import { TravelCrmBookings } from "../_shared/providers/travelcrm-bookings.ts";

async function runTest(companyId: string, key: IntegrationKey): Promise<string> {
  const i = await getIntegration(companyId, key);
  const c = i.config;
  const secret = (f: string) => getSecret(companyId, key, f);
  switch (key) {
    case "meta_whatsapp": {
      const token = await secret("token");
      if (!token) throw new Error("The access token is required");
      const version = c.graph_version || META_GRAPH_VERSION();
      const numeric = (v: unknown) => /^\d{6,20}$/.test(String(v ?? ""));
      const notes: string[] = [];
      if (!numeric(c.waba_id) || !numeric(c.phone_number_id)) {
        // Fill the IDs from what the token can reach, so nobody has to copy them from Meta.
        const d = await discoverWhatsApp(token, version, String(c.display_phone ?? ""), fetch, String(c.waba_id ?? ""));
        if (!d.found) {
          const list = d.choices.map((x) => `${x.displayPhone} (Phone number ID ${x.phoneNumberId}, WABA ${x.wabaId})`).join("; ");
          throw new Error(d.choices.length
            ? `This token reaches several numbers. Put the one to use in Display phone or Phone number ID: ${list}`
            : "Could not find a WhatsApp number with this token. Give the system user Full control of the WhatsApp account and the permissions whatsapp_business_messaging and whatsapp_business_management, then generate the token again. " +
              `Token check: ${d.token.valid ? "valid" : "NOT valid"}${d.token.error ? ` (${d.token.error})` : ""}; app ${d.token.appId ?? "?"}; user ${d.token.userId ?? "?"}; type ${d.token.type ?? "?"}; ` +
              `permissions ${d.token.scopes.filter((x) => x.startsWith("whatsapp") || x === "business_management").join(", ") || "none for WhatsApp"}; expires ${d.token.expires ?? "?"}.`);
        }
        Object.assign(c, { waba_id: d.found.wabaId, phone_number_id: d.found.phoneNumberId, display_phone: d.found.displayPhone ?? c.display_phone, verified_name: d.found.verifiedName });
        await db().from("integrations").update({ config: c }).eq("company_id", companyId).eq("key", "meta_whatsapp");
        notes.push(`Found ${d.found.verifiedName ?? ""} ${d.found.displayPhone ?? ""} and saved its IDs.`.replace(/\s+/g, " "));
      }
      const meta = new RealMeta({ phoneNumberId: c.phone_number_id, wabaId: c.waba_id, token }, version);
      // Label each Graph call so a failure says which step broke.
      const step = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
        try { return await fn(); } catch (e) { throw new Error(`${label}: ${(e as Error).message}`); }
      };
      const q = await step(`Reading number ${c.phone_number_id}`, () => meta.phoneQuality());
      // A number added in WhatsApp Manager must be registered for Cloud API once before it can send or
      // receive. Register it here with a two-step PIN kept in the vault (reused on later tests).
      const gv = `https://graph.facebook.com/${version}`;
      const info = await fetch(`${gv}/${c.phone_number_id}?fields=platform_type,status`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json()).catch(() => ({}));
      if (info?.platform_type && info.platform_type !== "CLOUD_API") {
        const pin = (await secret("two_step_pin")) ?? newPin();
        const r = await fetch(`${gv}/${c.phone_number_id}/register`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", pin }) });
        const rj = await r.json().catch(() => ({}));
        if (r.ok && rj?.success !== false) {
          await db().rpc("service_set_integration_secret", { p_company: companyId, p_key: "meta_whatsapp", p_field: "two_step_pin", p_value: pin });
          notes.push("Registered the number for Cloud API (two-step PIN saved in the vault).");
        } else {
          notes.push(`Could not register the number for Cloud API: ${rj?.error?.error_user_msg ?? rj?.error?.message ?? r.status}.`);
        }
      }
      const t = await step(`Reading templates of WhatsApp account ${c.waba_id}`, () => meta.listTemplates()).catch(async (e) => {
        // Show which WhatsApp accounts each permission of this token covers (no token content).
        const dbg = await fetch(`https://graph.facebook.com/${version}/debug_token?input_token=${encodeURIComponent(token)}`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json()).catch(() => ({}));
        const scopes = (dbg?.data?.granular_scopes ?? []).filter((g: any) => String(g.scope).startsWith("whatsapp") || g.scope === "business_management")
          .map((g: any) => `${g.scope} → ${(g.target_ids ?? ["all"]).join("/")}`).join("; ");
        notes.push(`${(e as Error).message}. Token covers: ${scopes || "?"} (app ${dbg?.data?.app_id ?? "?"}, user ${dbg?.data?.user_id ?? "?"}).`);
        return [];
      });
      // Receive this WhatsApp account's webhooks in our Meta app (idempotent).
      await fetch(`https://graph.facebook.com/${version}/${c.waba_id}/subscribed_apps`, { method: "POST", headers: { authorization: `Bearer ${token}` } })
        .then(async (r) => { if (!r.ok) notes.push(`Could not subscribe the app to webhooks: ${(await r.json().catch(() => ({})))?.error?.message ?? r.status}.`); });
      const appSecret = await secret("app_secret");
      if (!appSecret) throw new Error(`${notes.join(" ")} The number works, but the App Secret is missing: incoming messages cannot be verified. Paste it from App settings › Basic`.trim());
      if (appSecret === token || /^EAA/.test(appSecret) || !/^[0-9a-f]{32}$/.test(appSecret)) {
        throw new Error(`${notes.join(" ")} The number works, but the App Secret field holds the access token or another value. Paste the 32-character App Secret from App settings › Basic`.trim());
      }
      // Which WhatsApp accounts each WhatsApp permission of this token covers (never the token itself).
      const dbg = await fetch(`https://graph.facebook.com/${version}/debug_token?input_token=${encodeURIComponent(token)}`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json()).catch(() => ({}));
      const cover = (dbg?.data?.granular_scopes ?? []).filter((g: any) => String(g.scope).startsWith("whatsapp_business_m"))
        .map((g: any) => `${g.scope} → ${(g.target_ids ?? ["all"]).join("/")}`).join("; ");
      if (cover) notes.push(`Token covers: ${cover}.`);
      return [...notes, `Number quality ${q?.quality_rating}, tier ${q?.messaging_limit_tier}; ${t.length} templates found`].join(" ");
    }
    case "smtp":
      if (!c.host) throw new Error("Host is required");
      if (!c.from && !c.user) throw new Error("Enter a From address or a username");
      if ([993, 143, 995, 110].includes(Number(c.port))) throw new Error(`Port ${c.port} is for receiving mail. To send, use port 465.`);
      return await testSmtp({ host: c.host, port: Number(c.port ?? 587), user: c.user, password: (await secret("password")) ?? undefined });
    case "web_push": {
      const priv = await secret("private_key");
      if (!c.public_key || !priv) throw new Error("Generate the VAPID keys first");
      webpush.setVapidDetails(c.subject ?? "mailto:ops@muslimtravelbug.com", c.public_key, priv);
      return "VAPID keys are valid";
    }
    case "claude": {
      const k = await secret("api_key");
      if (!k) throw new Error("API key is required");
      return await testClaude(k);
    }
    case "openai": {
      const k = await secret("api_key");
      if (!k) throw new Error("API key is required");
      return await testOpenAi(k);
    }
    case "travelboost": {
      if (c.source === "travelcrm") {
        const crm = new TravelCrmSource(c.base_url || DEFAULT_TRAVELCRM_URL);
        const next = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 7);
        const r = await crm.searchProducts({ month: next, pax: 1 });
        return `TravelCRM answered: ${r.total} departures in ${next}`;
      }
      const tb = await realTravelBoostFor(companyId);
      const month = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 7);
      const r = await tb.searchProducts({ month, pax: 1 });
      if (!(await secret("webhook_secret"))) throw new Error("Webhook secret is required to verify TravelBoost events");
      return `TravelBoost answered: ${r.total} departures in ${month}`;
    }
    case "travelcrm_bookings": {
      const link = await secret("connector_link");
      if (!link) throw new Error("Paste the TravelCRM connector link first");
      const names = await new TravelCrmBookings(link).tools();
      const missing = ["match_leads_to_bookings", "search_bookings", "get_booking_summary"].filter((t) => !names.includes(t));
      if (missing.length) throw new Error("This link cannot read bookings. Create it under a Super Admin user in TravelCRM");
      return "TravelCRM answered: bookings and payments can be read";
    }
    case "bank_email": {
      if (!String(c.trusted_senders ?? "").trim()) throw new Error("Add at least one trusted sender address");
      return await (await realBankFor(companyId)).test();
    }
    case "hrboost": {
      const k = await secret("api_key");
      if (!c.base_url || !k) throw new Error("Base URL and API key are required");
      return await testHrBoost(c.base_url, k);
    }
    case "meta_ads": {
      const token = (await secret("token")) ?? (await getSecret(companyId, "meta_whatsapp", "token"));
      if (!c.ad_account_id || !token) throw new Error("Ad account ID and a token with ads_read are required");
      return await testMetaAds(c.ad_account_id, token, c.graph_version || META_GRAPH_VERSION());
    }
    case "sleekflow":
      throw new Error("SleekFlow is a one-off CSV import: use Contacts › Import CSV");
  }
}

export const handler = handle(async (req) => {
  const caller = await getCaller(req);
  requireRole(caller, ["owner", "admin"]);
  const body = await req.json().catch(() => ({}));
  const companyId = caller.kind === "user" ? caller.me.company_id : body.company_id;
  if (!companyId) throw new HttpError(400, "bad_request", "company_id required");

  if (body.action === "generate_vapid") {
    requireRole(caller, ["owner"]);
    const keys = webpush.generateVAPIDKeys();
    const i = await getIntegration(companyId, "web_push");
    await db().from("integrations").update({ config: { ...i.config, public_key: keys.publicKey, subject: i.config.subject ?? "mailto:ops@muslimtravelbug.com" } }).eq("company_id", companyId).eq("key", "web_push");
    await db().rpc("service_set_integration_secret", { p_company: companyId, p_key: "web_push", p_field: "private_key", p_value: keys.privateKey });
    return json({ ok: true, public_key: keys.publicKey });
  }
  if (body.action === "meta_deregister") {
    // Take the configured number off Cloud API so it can be deleted or moved in WhatsApp Manager.
    requireRole(caller, ["owner"]);
    const i = await getIntegration(companyId, "meta_whatsapp");
    const token = await getSecret(companyId, "meta_whatsapp", "token");
    const phone = String(i.config.phone_number_id ?? "");
    if (!token || !/^\d{6,20}$/.test(phone)) throw new HttpError(400, "not_configured", "No WhatsApp number configured");
    const r = await fetch(`https://graph.facebook.com/${i.config.graph_version || META_GRAPH_VERSION()}/${phone}/deregister`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new HttpError(400, "meta_error", j?.error?.error_user_msg ?? j?.error?.message ?? `HTTP ${r.status}`);
    await db().from("integrations").update({ status: "not_connected", config: { ...i.config, waba_id: "", phone_number_id: "" } }).eq("company_id", companyId).eq("key", "meta_whatsapp");
    return json({ ok: true, message: `Deregistered ${phone} from Cloud API` });
  }
  if (body.action === "meta_unsubscribe_waba") {
    // Stop receiving webhooks from a WhatsApp account we no longer serve. Removes only OUR app's
    // subscription; other apps (e.g. another provider on that account) keep theirs.
    requireRole(caller, ["owner"]);
    const i = await getIntegration(companyId, "meta_whatsapp");
    const token = await getSecret(companyId, "meta_whatsapp", "token");
    const waba = String(body.waba_id ?? "");
    if (!token || !/^\d{6,20}$/.test(waba)) throw new HttpError(400, "bad_request", "waba_id required");
    if (waba === String(i.config.waba_id ?? "")) throw new HttpError(400, "bad_request", "That is the account in use");
    const gv = `https://graph.facebook.com/${i.config.graph_version || META_GRAPH_VERSION()}`;
    const r = await fetch(`${gv}/${waba}/subscribed_apps`, { method: "DELETE", headers: { authorization: `Bearer ${token}` } });
    const j = await r.json().catch(() => ({}));
    const result = { ok: r.ok, message: r.ok ? `Unsubscribed our app from WhatsApp account ${waba}` : (j?.error?.message ?? `HTTP ${r.status}`) };
    await db().from("audit_log").insert({ company_id: companyId, action: "meta_unsubscribe_waba", detail: { waba, ...result } }).then(() => {}, () => {});
    console.log("meta_unsubscribe_waba", JSON.stringify(result));
    return json(result, r.ok ? 200 : 400);
  }
  if (body.action === "list_ads") {
    return json({ ok: true, ads: await listAds(companyId) });
  }

  if (body.action === "meta_signup_info") {
    const i = await getIntegration(companyId, "meta_whatsapp");
    const hasSecret = !!(await getSecret(companyId, "meta_whatsapp", "app_secret"));
    return json({
      ok: true, mock: !realAllowed("meta_whatsapp", MOCK_PROVIDERS(), REAL_PROVIDERS()), app_id: i.config.app_id ?? "", config_id: i.config.es_config_id ?? "",
      graph_version: i.config.graph_version || META_GRAPH_VERSION(), has_app_secret: hasSecret,
    });
  }
  if (body.action === "meta_embedded_signup") {
    requireRole(caller, ["owner"]);
    return json(await embeddedSignup(companyId, body));
  }

  const key = body.key as IntegrationKey;
  if (!key) throw new HttpError(400, "bad_request", "key required");
  const started = Date.now();
  try {
    const message = await runTest(companyId, key);
    const result = { ok: true, message, ms: Date.now() - started };
    await db().rpc("record_integration_test", { p_company: companyId, p_key: key, p_ok: true, p_result: result });
    return json(result);
  } catch (e) {
    const result = { ok: false, message: (e as Error).message, ms: Date.now() - started };
    await db().rpc("record_integration_test", { p_company: companyId, p_key: key, p_ok: false, p_result: result });
    return json({ ok: false, error: "test_failed", message: result.message }, 200);
  }
});

/** "Connect with Facebook": finish WhatsApp Embedded Signup, store the token in the vault, then run the normal test. */
async function embeddedSignup(companyId: string, body: { code?: string; waba_id?: string; phone_number_id?: string }) {
  const code = String(body.code ?? "");
  if (!code) throw new HttpError(400, "bad_request", "Missing the code from Facebook");
  const i = await getIntegration(companyId, "meta_whatsapp");
  const save = async (config: Record<string, unknown>, token: string) => {
    await db().from("integrations").update({ config: { ...i.config, ...config } }).eq("company_id", companyId).eq("key", "meta_whatsapp");
    await db().rpc("service_set_integration_secret", { p_company: companyId, p_key: "meta_whatsapp", p_field: "token", p_value: token });
  };

  if (!realAllowed("meta_whatsapp", MOCK_PROVIDERS(), REAL_PROVIDERS())) {
    // Demo: the mock Facebook dialog. Keeps the simulator's phone number so demo chats keep working.
    if (!code.startsWith("mock-")) throw new HttpError(400, "bad_request", "Demo mode only accepts the mock Facebook dialog");
    const phone = String(body.phone_number_id || "mock-phone-1");
    await save({ waba_id: String(body.waba_id || "mock-waba-1"), phone_number_id: phone, display_phone: i.config.display_phone || "+60 3-2788 0000", connected_via: "embedded_signup" }, `mock-token-${crypto.randomUUID().slice(0, 8)}`);
    const result = { ok: true, message: "Demo: connected through the mock Facebook dialog (no real messages are sent).", ms: 0 };
    await db().rpc("record_integration_test", { p_company: companyId, p_key: "meta_whatsapp", p_ok: true, p_result: result });
    return result;
  }

  const appSecret = await getSecret(companyId, "meta_whatsapp", "app_secret");
  if (!i.config.app_id || !appSecret) throw new HttpError(400, "not_configured", "Save the Meta App ID and App Secret first");
  const pin = newPin();
  const r = await completeEmbeddedSignup({
    appId: String(i.config.app_id), appSecret, code, wabaId: String(body.waba_id ?? ""), phoneNumberId: String(body.phone_number_id ?? ""),
    pin, version: i.config.graph_version || META_GRAPH_VERSION(),
  });
  await save({ waba_id: r.wabaId, phone_number_id: r.phoneNumberId, display_phone: r.displayPhone ?? i.config.display_phone, verified_name: r.verifiedName, connected_via: "embedded_signup" }, r.token);
  if (r.registered) await db().rpc("service_set_integration_secret", { p_company: companyId, p_key: "meta_whatsapp", p_field: "two_step_pin", p_value: pin });

  const started = Date.now();
  try {
    const message = await runTest(companyId, "meta_whatsapp");
    const result = { ok: true, message: [`Connected ${r.verifiedName ?? ""} ${r.displayPhone ?? ""}`.trim() + ".", message, ...r.warnings].join(" "), ms: Date.now() - started };
    await db().rpc("record_integration_test", { p_company: companyId, p_key: "meta_whatsapp", p_ok: true, p_result: result });
    return result;
  } catch (e) {
    const result = { ok: false, message: (e as Error).message, ms: Date.now() - started };
    await db().rpc("record_integration_test", { p_company: companyId, p_key: "meta_whatsapp", p_ok: false, p_result: result });
    return { ...result, error: "test_failed" };
  }
}
