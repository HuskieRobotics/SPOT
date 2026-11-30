/**
 * How a demo runs its matches with no admin (DM-MODE-2, RT-13, #374). At a real event an admin
 * chooses the current match and may let scouters in; on a demo SPOT does both: everyone waiting
 * with a robot goes in at once, and the next match comes up once the current one is over, so a
 * visitor who submits is given a robot in it.
 *
 * Pure: the runtime (`src/sessions/runtime.ts`) asks these after each device event.
 */
import type { MatchRef, ScheduledMatch } from "@/data/types";
import { holdsCurrent, type RegistryState } from "@/sessions/registry";
import { DEMO_SCOUTED } from "./mode";

/**
 * The current match is over: someone submitted it, and no connected scouter still holds one of
 * its robots unfinished. A scouter who closed the page holds theirs, but keeps no one waiting.
 */
export function demoMatchDone(state: RegistryState): boolean {
  if (!state.match) return false;
  const holders = Object.values(state.entries).filter((e) => holdsCurrent(state, e));
  return (
    holders.some((e) => e.status === "complete") &&
    holders.every((e) => e.status === "complete" || !e.connected)
  );
}

/** Someone connected holds a robot in the current match and has not been let in. */
export function demoWaiting(state: RegistryState): boolean {
  return Object.values(state.entries).some(
    (e) => e.connected && e.status === "waiting" && !e.entered && holdsCurrent(state, e),
  );
}

/**
 * The match after `current`: the next qualification, and after the last, the first one the
 * generated event left unscouted, so the demo never runs out of matches.
 */
export function nextDemoMatch(matches: ScheduledMatch[], current: MatchRef): MatchRef | null {
  const quals = matches.filter((m) => m.level === "qual").sort((a, b) => a.number - b.number);
  const next =
    (current.level === "qual" ? quals.find((m) => m.number > current.number) : undefined) ??
    quals.find((m) => m.number > DEMO_SCOUTED) ??
    quals[0];
  return next ? { level: "qual", number: next.number } : null;
}
