import { assertEquals } from "@std/assert";

Deno.test("itinerary file name shown to the customer", async () => {
  const { itineraryFileName } = await import("./tools.ts");
  assertEquals(itineraryFileName("KK & Kundasang", "pdf"), "Itinerari KK & Kundasang - Muslimtravelbug.pdf");
  assertEquals(itineraryFileName(null, "pdf"), "Itinerari - Muslimtravelbug.pdf");
  assertEquals(itineraryFileName("Hanoi / Sapa", "docx"), "Itinerari Hanoi Sapa - Muslimtravelbug.docx");
});

Deno.test("package name as a customer should see it", async () => {
  const { customerPackageName } = await import("./tools.ts");
  assertEquals(customerPackageName("33. CHINA - GUILIN & YANGSHUO 2027"), "Guilin & Yangshuo");
  assertEquals(customerPackageName("01. DOMESTIK - KK & KUNDASANG 2027"), "KK & Kundasang");
  assertEquals(customerPackageName("19.1 JEPUN - 7H5M TOKYO & MT FUJI (OD) 2027"), "7H5M Tokyo & MT Fuji (OD)");
  assertEquals(customerPackageName("24. 6H4M SALAM TAIWAN (1 DAY FREE AND EASY)"), "6H4M Salam Taiwan (1 Day Free And Easy)");
});
