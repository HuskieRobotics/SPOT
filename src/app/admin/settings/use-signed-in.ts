"use client";

/**
 * Whether this browser holds the admin's session (SEC-4): null until the server says. Only a
 * demo shows the settings page to someone not signed in (DM-MODE-6), so only a demo's panels
 * need to ask.
 */
import { useEffect, useState } from "react";
import { ADMIN_SESSION_API } from "@/auth/admin-paths";

export function useSignedIn(ask = true): boolean | null {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    if (!ask) return;
    let current = true;
    fetch(ADMIN_SESSION_API, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ signedIn?: boolean }>) : null))
      .then((session) => current && setSignedIn(session?.signedIn === true))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [ask]);
  return signedIn;
}
