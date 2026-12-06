import { describe, expect, it } from "vitest";
import { suggestAgentNames } from "@/lib/agent-names";

describe("agent name suggestions", () => {
  it("skips names of existing agents and staff", () => {
    const names = suggestAgentNames(["Nura", "Hana", "Nur Alya Sofea"], 3);
    expect(names).toEqual(["Mira", "Dania", "Laila"]);
  });
});
