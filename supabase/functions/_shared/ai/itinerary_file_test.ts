import { assertEquals } from "@std/assert";

Deno.test("itinerary file name shown to the customer", async () => {
  const { itineraryFileName } = await import("./tools.ts");
  assertEquals(itineraryFileName("KK & Kundasang", "pdf"), "Itinerari KK & Kundasang - Muslimtravelbug.pdf");
  assertEquals(itineraryFileName(null, "pdf"), "Itinerari - Muslimtravelbug.pdf");
  assertEquals(itineraryFileName("Hanoi / Sapa", "docx"), "Itinerari Hanoi Sapa - Muslimtravelbug.docx");
});
