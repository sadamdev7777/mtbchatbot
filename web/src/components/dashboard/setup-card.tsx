"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/misc";
import { INTEGRATIONS } from "@/lib/integrations-catalog";
import { supabaseBrowser } from "@/lib/supabase/client";

/** System setup progress: which integrations passed their connection test. */
export function SetupCard() {
  const [flags, setFlags] = useState<Record<string, string> | null>(null);
  useEffect(() => { supabaseBrowser().rpc("rpc_integration_flags").then(({ data }) => setFlags((data ?? {}) as Record<string, string>)); }, []);
  if (!flags) return null;
  const items = INTEGRATIONS.filter((i) => i.group !== "optional" || flags[i.key] === "connected");
  const done = items.filter((i) => flags[i.key] === "connected").length;
  const missing = items.filter((i) => flags[i.key] !== "connected");
  // Everything connected: nothing to show. Otherwise one line naming what is missing.
  if (!missing.length) return null;
  return (
    <Card className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm">
      <span className="font-semibold">System setup: {done} of {items.length} connected</span>
      <span className="text-muted">Still to connect: {missing.map((i) => i.name).join(", ")}</span>
      <Link href="/settings/integrations" className="ml-auto font-semibold">Integrations</Link>
    </Card>
  );
}
