// Model access: real Claude (official SDK, beta Messages API for server-side refusal fallbacks)
// or the deterministic mock model used when Claude is not connected in dev/tests.
import Anthropic from "@anthropic-ai/sdk";
import { runCostUsd } from "../core/rules.ts";
import { MOCK_PROVIDERS } from "../env.ts";
import { anthropicFor } from "../providers/claude.ts";
import { db } from "../db.ts";
import { mockModelCall } from "./mock-model.ts";

export type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
export type TextBlockParam = Anthropic.Beta.Messages.BetaTextBlockParam;
export type ToolDef = Anthropic.Beta.Messages.BetaTool;
export type ContentBlock = Anthropic.Beta.Messages.BetaContentBlock;
export type ToolUseBlock = Anthropic.Beta.Messages.BetaToolUseBlock;

export type Purpose = "agent" | "router" | "summary" | "rewrite" | "judge" | "itinerary" | "night" | "receipt" | "followup";

export interface ModelCall {
  purpose: Purpose;
  model: string;
  system: TextBlockParam[];
  messages: MessageParam[];
  tools?: ToolDef[];
  maxTokens?: number;
  effort?: "low" | "medium" | "high" | "xhigh";
  /** JSON schema for structured output (output_config.format). */
  jsonSchema?: Record<string, unknown>;
  /** When set, the reply is streamed and each piece of text is passed here as it arrives (the full result is still returned). */
  onText?: (delta: string) => void;
  /** Cache the whole conversation so far: worth it when the same call is repeated with more added (tool rounds). */
  cacheConversation?: boolean;
}

export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number }
export interface ModelResult { content: ContentBlock[]; stopReason: string | null; usage: Usage; model: string; costUsd: number }

export interface ChatModel {
  readonly mode: "real" | "mock";
  call(c: ModelCall): Promise<ModelResult>;
}

/** Sonnet/Opus support the server-side refusal fallback ("default" routing by refusal category). */
function supportsFallback(model: string): boolean {
  return /^claude-(sonnet|opus)-5-5/.test(model);
}

/** The Anthropic account has no credit left, or its own monthly limit is reached: no assistant can answer until that is fixed. */
export function outOfCredit(e: unknown): boolean {
  return /credit balance is too low|spend(ing)? limit|usage limits?\b|billing_error/i.test(String((e as Error)?.message ?? e)) && !/rate.?limit/i.test(String((e as Error)?.message ?? e));
}

/** Tells the owner and admins on their phones, at most every three hours while it lasts. */
async function alertOutOfCredit(companyId: string): Promise<void> {
  const { data: people } = await db().from("members").select("id").eq("company_id", companyId).in("role", ["owner", "admin"]).eq("status", "active");
  const { count } = await db().from("notifications").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("event", "spend_cap")
    .eq("title", CREDIT_TITLE).gt("created_at", new Date(Date.now() - 3 * 3600_000).toISOString());
  if (count) return;
  for (const m of people ?? []) {
    await db().rpc("notify_member", { p_member: m.id, p_event: "spend_cap", p_title: CREDIT_TITLE,
      p_body: "Claude credit or its monthly limit has run out. Please answer customers yourself until it is topped up at platform.claude.com, Billing.", p_link: "/inbox" });
  }
}
const CREDIT_TITLE = "AI has stopped answering";

export class RealModel implements ChatModel {
  readonly mode = "real" as const;
  constructor(private client: Anthropic, private companyId?: string) {}
  async call(c: ModelCall): Promise<ModelResult> {
    try {
      return await this.send(c);
    } catch (e) {
      if (this.companyId && outOfCredit(e)) await alertOutOfCredit(this.companyId).catch((x) => console.error("credit alert", x));
      throw e;
    }
  }
  private async send(c: ModelCall): Promise<ModelResult> {
    const params: Record<string, unknown> = {
      model: c.model,
      max_tokens: c.maxTokens ?? 16000,
      system: c.system,
      messages: c.messages,
      ...(c.cacheConversation ? { cache_control: { type: "ephemeral" } } : {}),
      ...(c.tools?.length ? { tools: c.tools } : {}),
      output_config: {
        ...(c.effort ? { effort: c.effort } : {}),
        ...(c.jsonSchema ? { format: { type: "json_schema", schema: c.jsonSchema } } : {}),
      },
    };
    if (supportsFallback(c.model)) {
      params.betas = ["server-side-fallback-2026-07-01"];
      params.fallbacks = "default";
    }
    let res: Anthropic.Beta.Messages.BetaMessage;
    const plain = () => this.client.beta.messages.create(params as unknown as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming);
    if (c.onText) {
      let any = false;
      try {
        const stream = this.client.beta.messages.stream(params as unknown as Anthropic.Beta.Messages.MessageCreateParamsStreaming);
        stream.on("text", (delta: string) => { any = true; try { c.onText!(delta); } catch { /* a listener must never break the reply */ } });
        res = await stream.finalMessage();
      } catch (e) {
        // Streaming is only a speed-up: if it fails before any text arrived, answer the ordinary way instead of staying silent.
        if (any) throw e;
        console.error("stream failed, falling back to a plain call", e);
        res = await plain();
      }
    } else {
      res = await plain();
    }
    const usage: Usage = {
      input: res.usage.input_tokens ?? 0,
      output: res.usage.output_tokens ?? 0,
      cacheRead: res.usage.cache_read_input_tokens ?? 0,
      cacheWrite: res.usage.cache_creation_input_tokens ?? 0,
    };
    return { content: res.content, stopReason: res.stop_reason, usage, model: res.model, costUsd: runCostUsd(res.model, usage, res.usage.cache_creation?.ephemeral_1h_input_tokens ?? 0) };
  }
}

export class MockModel implements ChatModel {
  readonly mode = "mock" as const;
  call(c: ModelCall): Promise<ModelResult> {
    return Promise.resolve(mockModelCall(c));
  }
}

/** Real Claude when connected; the mock model in local dev/tests (MOCK_PROVIDERS); otherwise null (AI inactive). */
export async function modelFor(companyId: string): Promise<ChatModel | null> {
  const client = await anthropicFor(companyId);
  if (client) return new RealModel(client, companyId);
  return MOCK_PROVIDERS() ? new MockModel() : null;
}

export function textOf(content: ContentBlock[]): string {
  return content.filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
}

export function jsonOf<T>(content: ContentBlock[]): T | null {
  const t = textOf(content);
  try {
    return JSON.parse(t) as T;
  } catch {
    const m = t.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { return JSON.parse(m[0]) as T; } catch { return null; }
  }
}
