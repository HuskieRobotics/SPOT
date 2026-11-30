/**
 * Whether this server is a demo (#374), as the browser learns it from `/api/demo`: once per page
 * load, shared by every component that asks. Demo mode is set as the server starts, so a page
 * built ahead of time cannot know it (DM-MODE-3). With no connection, the answer is "not a demo"
 * until the next ask.
 */
import { useEffect, useState } from "react";

export interface DemoInfo {
  demo: boolean;
  /** The demo's event code and join code, which a demo shows to everyone. */
  event?: string;
  joinCode?: string | null;
  /** How many of the generated event's matches come scouted. */
  scouted?: number;
}

let asked: Promise<DemoInfo> | null = null;

export function askDemo(fetchImpl: typeof fetch = fetch): Promise<DemoInfo> {
  asked ??= fetchImpl("/api/demo", { cache: "no-store" })
    .then(async (r) => (r.ok ? ((await r.json()) as DemoInfo) : { demo: false }))
    .catch(() => {
      asked = null; // no connection: ask again next time
      return { demo: false };
    });
  return asked;
}

/** The demo's answer, or null until it arrives. */
export function useDemo(): DemoInfo | null {
  const [info, setInfo] = useState<DemoInfo | null>(null);
  useEffect(() => {
    let live = true;
    void askDemo().then((answer) => {
      if (live) setInfo(answer);
    });
    return () => {
      live = false;
    };
  }, []);
  return info;
}
