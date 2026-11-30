"use client";

/**
 * Resetting a demo (#374, AD-27, DM-MODE-4): only on a demo. A visitor can see it, and is told
 * why it is refused (DM-MODE-6); the team's own admin, signed in, resets it.
 */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useDemo } from "@/lib/demo";
import { cn } from "@/lib/utils";
import { adminFetch } from "../admin-api";
import { panel } from "../styles";

export function DemoReset() {
  const demo = useDemo();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  if (demo?.problem)
    // SPOT_DEMO=true on a database that is not the demo's own: shut, and only an admin sees why.
    return (
      <section aria-labelledby="demo-heading" className={panel}>
        <h2 id="demo-heading" className="text-xl font-semibold">
          Demo
        </h2>
        <p role="alert" className="text-destructive text-sm">
          <code className="font-mono">SPOT_DEMO=true</code>, but the demo is shut: {demo.problem}
        </p>
      </section>
    );
  if (!demo?.demo) return null;

  async function reset() {
    if (
      !window.confirm(
        "Reset the demo? Everything visitors added goes, and every device signs in again.",
      )
    )
      return;
    setBusy(true);
    const reply = await adminFetch<{ event: string }>("/api/admin/demo", { action: "reset" });
    setBusy(false);
    setMessage(
      reply.ok
        ? { text: `${reply.value.event} was generated again.` }
        : { text: reply.message, error: true },
    );
  }

  return (
    <section aria-labelledby="demo-heading" className={panel}>
      <h2 id="demo-heading" className="text-xl font-semibold">
        Demo
      </h2>
      <p className="text-sm">
        This server is a demo (<code className="font-mono">SPOT_DEMO=true</code>). Visitors can look
        at every admin page but change nothing. Resetting clears the records and names visitors
        added and generates <span className="font-mono">{demo.event}</span> again, with the same
        join code. Every device signs in again.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" disabled={busy} onClick={() => void reset()}>
          {busy ? "Resetting…" : "Reset the demo"}
        </Button>
        <p role="status" className={cn("text-sm", message?.error && "text-destructive")}>
          {message?.text}
        </p>
      </div>
    </section>
  );
}
