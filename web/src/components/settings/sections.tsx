import type { ReactNode } from "react";

/** Every settings page: its icon, its group and one line on what it is for. */
export const SECTION: Record<string, { group: string; hint: string; tint: string; icon: ReactNode }> = {
  staff: { group: "Company", hint: "Who can sign in, and which chats they get", tint: "#0E7C66", icon: <><circle cx="9" cy="8" r="3.500" /><path d="M2.500 20c0-3.600 2.900-6 6.500-6s6.500 2.400 6.500 6" /><path d="M16 4.800a3.500 3.500 0 0 1 0 6.400M18.500 14.600c1.900.9 3 2.900 3 5.400" /></> },
  channel: { group: "Company", hint: "Your business number and its health", tint: "#128C4B", icon: <path d="M21 11.500a8.500 8.500 0 0 1-12.600 7.400L3.500 20.500l1.600-4.700A8.500 8.500 0 1 1 21 11.500z" /> },
  bank: { group: "Company", hint: "Where customers pay their deposit", tint: "#7A5AF8", icon: <><path d="M3 9.500L12 4l9 5.500H3z" /><path d="M5.500 10v7M10 10v7M14 10v7M18.500 10v7M3.500 20h17" /></> },
  labels: { group: "Chats", hint: "Tags that help you find a chat again", tint: "#B54708", icon: <><path d="M3.500 11.800V4.500a1 1 0 0 1 1-1h7.300l8.700 8.700a1.500 1.500 0 0 1 0 2.100l-6.200 6.200a1.500 1.500 0 0 1-2.100 0z" /><circle cx="8.200" cy="8.200" r="1.300" /></> },
  automation: { group: "Chats", hint: "What happens by itself, day and night", tint: "#5B4BC4", icon: <path d="M13 2.500L4.500 14H11l-1 7.500L18.500 10H12z" /> },
  integrations: { group: "Connections", hint: "WhatsApp, Claude, TravelCRM and others", tint: "#175CD3", icon: <><path d="M9 3v5M15 3v5M6.500 8h11v3.500a5.500 5.500 0 0 1-11 0z" /><path d="M12 17v4" /></> },
  activity: { group: "Connections", hint: "Who changed what, and when", tint: "#475467", icon: <><circle cx="12" cy="12" r="8.500" /><path d="M12 7v5.200l3.300 2" /></> },
  notifications: { group: "You", hint: "What you hear about, and when it stays quiet", tint: "#C11574", icon: <><path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6" /><path d="M10 19a2 2 0 0 0 4 0" /></> },
};
export const GROUPS = ["Company", "Chats", "Connections", "You"];

export function SectionIcon({ k, size = 40 }: { k: string; size?: number }) {
  const s = SECTION[k];
  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center rounded-[28%]" style={{ width: size, height: size, background: `color-mix(in srgb, ${s.tint} 13%, white)`, color: s.tint }}>
      <svg width={size * 0.52} height={size * 0.52} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{s.icon}</svg>
    </span>
  );
}
