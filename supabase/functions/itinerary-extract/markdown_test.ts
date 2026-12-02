import { assert } from "@std/assert";
import { itineraryMarkdown } from "./handler.ts";

Deno.test("itinerary markdown includes flights and paid extras when present, and works without them", () => {
  const base = { days: [{ day: 1, route: "KL - KK", activities: ["Tiba"], meals: [], hotel: null }], included: [], not_included: [], free_and_easy: [], questions: [] };
  const md = itineraryMarkdown({ ...base, flights: ["MH 2610 KUL-BKI 09:15-11:55"], extras: ["Island Hopping RM115"] }, [], "all", "341");
  assert(md.includes("## Flights") && md.includes("MH 2610") && md.includes("Island Hopping RM115"));
  assert(!itineraryMarkdown(base, [], "all", "341").includes("## Flights"));
});
