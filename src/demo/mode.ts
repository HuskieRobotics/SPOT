/**
 * Demo mode (docs/spec/01 DM-MODE-1 to DM-MODE-6, #374): a server where anyone can try SPOT with
 * nothing to install. They scout a pretend match alone and see it in analysis.
 *
 * It is a property of the deployment (DM-MODE-3): `SPOT_DEMO=true` in the server's environment,
 * read once as the server starts. No setting or request turns it on or off while SPOT runs, so a
 * real event's server can never become a demo by mistake.
 *
 * Constants only, and no database: `src/proxy.ts` reads it too.
 */
import { qualCount } from "@/generate/qual-schedule";

type Env = Readonly<Record<string, string | undefined>>;

/** Whether an environment asks for demo mode. */
export function demoFrom(env: Env): boolean {
  return env.SPOT_DEMO === "true";
}

/** Read once, when the server first loads this module (DM-MODE-3). */
const DEMO = demoFrom(process.env);

export function isDemo(): boolean {
  return DEMO;
}

/**
 * The demo's one event, `demo_event`. Its TBA key names no season folder, so the active
 * season's configuration reads it (CS-17): on a demo, `config/demo`, the 2025 game (#440).
 */
export const DEMO_TBA_KEY = "demo";
export const DEMO_LABEL = "event";
export const DEMO_EVENT_CODE = `${DEMO_TBA_KEY}_${DEMO_LABEL}`;

/**
 * The generated event's 38 teams (#440): numbers no FRC team has, 99001 to 99038, so nobody
 * takes a made-up result for a real team's. FRC's newest teams are near 11000. No nicknames: a
 * made-up name could look real too.
 */
export const DEMO_TEAMS: readonly string[] = Array.from({ length: 38 }, (_, i) =>
  String(99001 + i),
);

/**
 * The generated event (docs/spec/22) is the size of 2025ilch, a regional (#440): 38 teams playing
 * 11 qualifications each, so 70 qualifications, two teams playing a twelfth to fill the last
 * one. No playoffs. The first 51 are scouted, as 2025ilch's first day played: a visitor scouts
 * from the second morning on.
 */
export const DEMO_MATCHES_PER_TEAM = 11;
export const DEMO_MATCHES = qualCount(DEMO_TEAMS.length, DEMO_MATCHES_PER_TEAM);
export const DEMO_SCOUTED = 51;
export const DEMO_SEED = "spot-demo";

/**
 * Whether SPOT reads an event's schedule and results from TBA. The demo's are generated, and TBA
 * has no event `demo`, so they are never read from it.
 */
export function readsTba(event: { tbaKey: string }): boolean {
  return event.tbaKey !== DEMO_TBA_KEY;
}

/** The answer to a visitor's change on an admin page (DM-MODE-6). */
export const DEMO_READ_ONLY = {
  error: "demo",
  message:
    "This is a demo of SPOT: you can look at every admin page, but not change anything. Scout a match from the home page, then see it on the analysis page.",
} as const;

/** The answer to a visitor asking for a backup (ST-15): it holds every name visitors entered. */
export const DEMO_ADMIN_ONLY = {
  error: "demo-admin-only",
  message:
    "Only the demo's own admin can download a backup: it holds every name visitors entered. Sign in first.",
} as const;
