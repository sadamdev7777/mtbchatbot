"use client";
import { useSyncExternalStore } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

/** When this staff member last opened each chat. One small store shared by the chat list and the open chat. */
let reads = new Map<string, string>();
let loadedFor = "";
const listeners = new Set<() => void>();
const emit = () => { reads = new Map(reads); for (const l of listeners) l(); };

export async function loadReads(memberId: string): Promise<void> {
  if (loadedFor === memberId) return;
  loadedFor = memberId;
  const { data } = await supabaseBrowser().from("conversation_reads").select("conversation_id, read_at").eq("member_id", memberId).limit(2000);
  for (const r of data ?? []) if (!reads.has(r.conversation_id) || reads.get(r.conversation_id)! < r.read_at) reads.set(r.conversation_id, r.read_at);
  emit();
}

/** Opening a chat (or seeing a new message arrive in the open one) marks it read. */
export function markRead(me: { member_id: string; company_id: string }, conversationId: string): void {
  const now = new Date().toISOString();
  reads.set(conversationId, now);
  emit();
  void supabaseBrowser().from("conversation_reads")
    .upsert({ member_id: me.member_id, conversation_id: conversationId, company_id: me.company_id, read_at: now }, { onConflict: "member_id,conversation_id" })
    .then(() => {});
}

/** Marked unread by hand: stored as a read time far in the past, so it shows unread even with nothing new from the customer. */
export const MANUAL_UNREAD = "1970-01-01T00:00:00.000Z";
export function markUnread(me: { member_id: string; company_id: string }, conversationId: string): void {
  reads.set(conversationId, MANUAL_UNREAD);
  // If it is the chat on screen, it stays unread until the person touches it again.
  noteAutoOpened(conversationId);
  emit();
  window.dispatchEvent(new CustomEvent("mtb:unread", { detail: conversationId }));
  void supabaseBrowser().from("conversation_reads")
    .upsert({ member_id: me.member_id, conversation_id: conversationId, company_id: me.company_id, read_at: MANUAL_UNREAD }, { onConflict: "member_id,conversation_id" })
    .then(() => {});
}

/** A chat the inbox opened by itself (the first of the list on desktop). It is not read until the person touches it. */
let openedByItself: string | null = null;
export function noteAutoOpened(conversationId: string): void { openedByItself = conversationId; }
export function wasAutoOpened(conversationId: string): boolean { return openedByItself === conversationId; }
export function clearAutoOpened(conversationId: string): void { if (openedByItself === conversationId) openedByItself = null; }

export function useReads(): Map<string, string> {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => reads, () => reads);
}

/** The customer has written since this person last opened the chat. */
export function isUnread(readAt: string | undefined, lastInboundAt: string | null | undefined): boolean {
  if (readAt && Date.parse(readAt) === 0) return true;
  if (!lastInboundAt) return false;
  return !readAt || Date.parse(readAt) < Date.parse(lastInboundAt);
}

/** Who wrote the last message, read from the "*Name*" line our own messages start with. */
export function previewSender(preview: string | null | undefined, lastInboundAt: string | null | undefined, lastMessageAt: string | null | undefined, myName: string): string {
  if (lastInboundAt && lastMessageAt && Date.parse(lastInboundAt) >= Date.parse(lastMessageAt)) return "";
  const name = /^\*([^*\n]+)\*\n/.exec(preview ?? "")?.[1]?.trim();
  if (!name) return "";
  return name.toLowerCase() === myName.trim().toLowerCase() ? "You: " : `${name.split(" ")[0]}: `;
}
