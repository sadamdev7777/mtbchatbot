/**
 * Changes the address without asking the server for the page again. Next keeps useSearchParams and
 * usePathname in step with the browser history, so a tab or an open chat held in the address switches at once.
 * (router.push/replace make a round trip to the server first, which is what made the inbox feel stuck.)
 */
export function shallow(url: string, mode: "push" | "replace" = "replace"): void {
  if (mode === "push") window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}
