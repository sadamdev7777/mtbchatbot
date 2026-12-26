import { db } from "./db.ts";
import { MOCK_PROVIDERS, REAL_PROVIDERS } from "./env.ts";

export type IntegrationKey = "meta_whatsapp" | "smtp" | "web_push" | "claude" | "openai" | "travelboost" | "travelcrm_bookings" | "bank_email" | "hrboost" | "meta_ads" | "sleekflow";

export interface IntegrationState {
  key: IntegrationKey;
  status: "not_connected" | "connected" | "error";
  config: Record<string, any>;
  secretFields: string[];
}

export async function getIntegration(companyId: string, key: IntegrationKey): Promise<IntegrationState> {
  const { data } = await db().from("integrations").select("key,status,config,secret_refs").eq("company_id", companyId).eq("key", key).maybeSingle();
  return {
    key,
    status: (data?.status ?? "not_connected") as IntegrationState["status"],
    config: (data?.config ?? {}) as Record<string, any>,
    secretFields: Object.keys((data?.secret_refs ?? {}) as Record<string, unknown>),
  };
}

export async function getSecret(companyId: string, key: IntegrationKey, field: string): Promise<string | null> {
  const { data } = await db().rpc("integration_secret", { p_company: companyId, p_key: key, p_field: field });
  return (data as string | null) ?? null;
}

/**
 * Real provider only when the integration passed its connection test and the MOCK_PROVIDERS
 * override is off (or the key is listed in REAL_PROVIDERS). Everything else runs on the mock/manual path.
 */
export async function useReal(companyId: string, key: IntegrationKey): Promise<boolean> {
  if (!realAllowed(key, MOCK_PROVIDERS(), REAL_PROVIDERS())) return false;
  return (await getIntegration(companyId, key)).status === "connected";
}

/** MOCK_PROVIDERS forces mocks, except for integrations listed in REAL_PROVIDERS and the bank inbox: it only reads, and a
 *  pretend inbox next to a connected one would hide that no payment is ever found. */
export function realAllowed(key: IntegrationKey, mock: boolean, realList: string[]): boolean {
  return !mock || key === "bank_email" || realList.includes(key);
}
