"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

/** "Are you sure?" in the app's own dialog, saying plainly what will be lost. */
export function ConfirmDelete({ title, children, action = "Delete", onCancel, onConfirm }: { title: string; children: React.ReactNode; action?: string; onCancel: () => void; onConfirm: () => Promise<void> | void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={onCancel} title={title} footer={<>
      <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      <Button variant="danger" disabled={busy} onClick={async () => { setBusy(true); await onConfirm(); setBusy(false); }}>{busy ? "Deleting…" : action}</Button>
    </>}>
      <div className="text-sm text-body">{children}</div>
    </Dialog>
  );
}
