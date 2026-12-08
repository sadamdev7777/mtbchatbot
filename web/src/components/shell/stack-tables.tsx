"use client";
import { useEffect } from "react";

/**
 * Gives every cell of a "stack-sm" table the heading of its column (data-label), so on a phone the CSS can
 * show a row as a card with "Heading  value" lines. One observer for the whole app; pages only add the class.
 */
export function StackTables() {
  useEffect(() => {
    const label = () => {
      for (const table of document.querySelectorAll<HTMLTableElement>("table.stack-sm")) {
        const heads = [...table.querySelectorAll("thead th")].map((th) => (th.textContent ?? "").trim());
        if (!heads.length) continue;
        for (const row of table.querySelectorAll("tbody tr")) {
          [...row.children].forEach((cell, i) => {
            const want = heads[i] ?? "";
            if ((cell as HTMLElement).dataset.label !== want) (cell as HTMLElement).dataset.label = want;
          });
        }
      }
    };
    label();
    let wait: ReturnType<typeof setTimeout> | null = null;
    const obs = new MutationObserver(() => { if (wait) return; wait = setTimeout(() => { wait = null; label(); }, 120); });
    obs.observe(document.body, { childList: true, subtree: true });
    return () => { obs.disconnect(); if (wait) clearTimeout(wait); };
  }, []);
  return null;
}
