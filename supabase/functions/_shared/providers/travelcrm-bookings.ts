// TravelCRM's read-only connector (https://mcp.travelcrm.co/mcp): which phone numbers have a booking, and what was paid.
// It answers JSON-RPC and is reached with a personal key a Super Admin creates in TravelCRM. Never log the key or the URL.
// Limits per key: 30 requests a minute and 500 records a day (each phone looked up is one record).
export const BOOKINGS_URL = "https://mcp.travelcrm.co/mcp";

export interface MatchedBooking { order_code: string; status: string; package?: string | null; departure_date?: string | null; created_at?: string | null }
export interface PhoneMatch { phone_normalized: string; conversion_status: string; bookings?: MatchedBooking[] }
export interface FoundBooking { id: number; code: string; status: string; customer_name?: string | null; group_id?: number | null; pax?: number | null; created_at?: string | null; package_id?: number | null; package_name?: string | null; departure_date?: string | null; destination?: string | null }
export interface BookingMoney { approved_payment_total?: number | null; discounts?: { total?: number | null } | null }

/** Accepts the whole connector link TravelCRM's Copy button gives, or only the key. */
export function connectorKey(saved: string): string {
  const t = saved.trim();
  return /^https?:\/\//i.test(t) ? new URL(t).searchParams.get("key") ?? "" : t;
}

/** The connector answers as plain JSON or as an event stream; both carry one JSON-RPC message. */
export function readRpc(text: string): any {
  const data = text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
  return JSON.parse(data.length ? data.at(-1)! : text);
}

export class TravelCrmBookings {
  private key: string;
  constructor(saved: string, private fetcher: typeof fetch = fetch) { this.key = connectorKey(saved); }

  private async rpc(method: string, params: unknown): Promise<any> {
    if (!this.key) throw new Error("Paste the TravelCRM connector link first");
    let res: Response;
    try {
      res = await this.fetcher(`${BOOKINGS_URL}?key=${encodeURIComponent(this.key)}`, {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(20_000),
      });
    } catch { throw new Error("TravelCRM did not answer"); } // the original error can contain the link, and so the key
    const text = await res.text();
    if (res.status === 401) throw new Error("TravelCRM refused this link. Create a new one in TravelCRM and paste it here");
    if (!res.ok) throw new Error(`TravelCRM connector answered ${res.status}`);
    const msg = readRpc(text);
    if (msg.error) throw new Error(`TravelCRM: ${String(msg.error.message ?? "request refused").slice(0, 160)}`);
    return msg.result;
  }

  async tools(): Promise<string[]> { return ((await this.rpc("tools/list", {})).tools ?? []).map((t: { name: string }) => t.name); }

  private async call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const r = await this.rpc("tools/call", { name, arguments: args });
    const text = r?.content?.find((c: { type: string }) => c.type === "text")?.text ?? "";
    if (r?.isError) throw new Error(`TravelCRM: ${String(text).slice(0, 160)}`);
    return (r?.structuredContent ?? JSON.parse(text)) as T;
  }

  /** Which of these phones have a booking made from the day before their first message onwards. */
  async match(leads: { phone: string; lead_date: string }[]): Promise<PhoneMatch[]> {
    const r = await this.call<{ rows?: PhoneMatch[] }>("match_leads_to_bookings", { phones: leads.map((l) => l.phone), leads });
    return r.rows ?? [];
  }
  async byCode(code: string): Promise<FoundBooking | null> {
    const r = await this.call<{ rows?: FoundBooking[] }>("search_bookings", { search: code, limit: 5 });
    return (r.rows ?? []).find((b) => b.code?.toUpperCase() === code.toUpperCase()) ?? null;
  }
  money(id: number): Promise<BookingMoney> { return this.call("get_booking_summary", { id }); }
}
