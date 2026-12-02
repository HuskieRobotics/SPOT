"use client";

/**
 * Resetting a demo (#374, AD-27, DM-MODE-4): only on a demo. A visitor can see it, and is told
 * why it is refused (DM-MODE-6); the team's own admin, signed in, resets it. On a demo no admin
 * page asks for the password, so until someone signs in, the panel links to the sign-in page,
 * which comes back here (#440).
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ADMIN_SESSION_API, ADMIN_SIGN_IN_PAGE } from "@/auth/admin-paths";
import { SETTINGS_PAGE } from "@/components/server-notice";
import { useDemo } from "@/lib/demo";
import { cn } from "@/lib/utils";
import { adminFetch } from "../admin-api";
import { panel } from "../styles";

export function DemoReset() {
  const demo = useDemo();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  // Whether this browser holds the admin's session: null until the server says.
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const isDemo = demo?.demo === true;
  useEffect(() => {
    if (!isDemo) return;
    let current = true;
    fetch(ADMIN_SESSION_API, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ signedIn?: boolean }>) : null))
      .then((session) => current && setSignedIn(session?.signedIn === true))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [isDemo]);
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
      {signedIn === false && (
        <p data-testid="demo-sign-in" className="text-sm">
          Only the demo&apos;s own admin can reset it, after{" "}
          <Link
            href={`${ADMIN_SIGN_IN_PAGE}?next=${encodeURIComponent(SETTINGS_PAGE)}`}
            className="text-primary underline underline-offset-4"
          >
            signing in
          </Link>{" "}
          with its password.
        </p>
      )}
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
