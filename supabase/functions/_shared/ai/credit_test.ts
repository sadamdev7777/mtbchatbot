import { assert } from "@std/assert";
import { outOfCredit } from "./model.ts";

Deno.test("knows when the Claude account has run out, and does not mistake a busy moment for it", () => {
  assert(outOfCredit(new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}')));
  assert(outOfCredit(new Error("You have reached your specified API usage limits. You will regain access on 2027-01-01")));
  assert(!outOfCredit(new Error("429 rate_limit_error: this request would exceed your organization's rate limit")));
  assert(!outOfCredit(new Error("529 overloaded_error")));
});
