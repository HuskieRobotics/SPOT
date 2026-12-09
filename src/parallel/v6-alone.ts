/**
 * Checking an event scouted on v6 alone for lost data (#486, docs/spec/21 §8): Week 0 has no
 * legacy app beside v6 (decided 2026-12-09), so the reference is what should have been scouted.
 *
 * The reference (decided 2026-12-09) is TBA's results when the event has them: every
 * qualification match TBA has a score breakdown for. Otherwise it is v6's own schedule (the
 * matches an admin typed, or TBA's schedule) from Qual 1 through the match v6 is on now, so an
 * event TBA doesn't publish can be checked too. `matches` narrows either.
 *
 * Each robot in those matches with no record in v6 is put in one group by what v6's assignments
 * say (DV-16):
 *  - a scouter finished it, and no record reached the server: lost, as #484 counts it;
 *  - a scouter still held it: lost too (decided 2026-12-09), since the match is over and its
 *    record is on a phone, in a QR code nobody scanned, or gone;
 *  - nobody scouted it to the end (never held, or released with no replacement): a staffing gap;
 *  - an admin deleted its record (DV-20): not lost.
 */
import type { TbaMatch } from "@/analysis/enrichment/tba";
import { toTeamKey, type TeamKey } from "@/data/team";
import type {
  Assignment,
  DeletedPerformance,
  Schedule,
  SpotEvent,
  TeamMatchPerformance,
} from "@/data/types";
import { byMatch, robotKey, type HeldRobot, type RobotMatch } from "./compare";

export interface V6AloneInputs {
  event: SpotEvent;
  performances: readonly TeamMatchPerformance[];
  deleted: readonly DeletedPerformance[];
  assignments: readonly Assignment[];
  /** The event's TBA copy, or null when TBA was never read for it. */
  tba: { matches: readonly TbaMatch[] } | null;
  /** The event's schedule, or null when it has none. */
  schedule: Schedule | null;
  /** Only qualification matches from..to, inclusive. */
  matches?: { from: number; to: number };
}

export interface V6AloneReport {
  event: string;
  /** What the robots were checked against, and how many matches it held. */
  reference: {
    source: "tba" | "manual-schedule" | "tba-schedule" | "none";
    matches: number;
    /** For a schedule: the last qualification match counted, the one v6 is on. */
    through: number | null;
  };
  range: { from: number; to: number } | null;
  /** Robots in the reference's matches. */
  expected: number;
  /** Of those, the robots with a record in v6. */
  recorded: number;
  /** A v6 scouter finished the match, and no record reached the server: lost. */
  finishedWithoutRecord: HeldRobot[];
  /** A v6 scouter still held it after the match: lost. */
  stillHeld: HeldRobot[];
  /** Nobody scouted it to the end: never held, or released with no replacement. */
  notScouted: RobotMatch[];
  /** An admin deleted its record (DV-20): not lost. */
  deleted: RobotMatch[];
  /** Records in those matches for a robot the reference doesn't have there, such as a mistyped team. */
  notInReference: RobotMatch[];
  lostData: boolean;
}

/** Each qualification match's six teams, from whichever reference applies. */
function referenceOf(inputs: V6AloneInputs): {
  source: V6AloneReport["reference"]["source"];
  teams: Map<number, TeamKey[]>;
  through: number | null;
} {
  const keys = (list: readonly (string | null)[]) =>
    list.map((k) => (k === null ? null : toTeamKey(k))).filter((t): t is TeamKey => t !== null);

  const played = (inputs.tba?.matches ?? []).filter(
    (m) => m.comp_level === "qm" && m.score_breakdown,
  );
  if (played.length > 0)
    return {
      source: "tba",
      teams: new Map(
        played.map((m) => [
          m.match_number,
          keys(Object.values(m.alliances).flatMap((a) => a.team_keys)),
        ]),
      ),
      through: null,
    };

  const schedule = inputs.schedule;
  const manual = (schedule?.manual.length ?? 0) > 0;
  const list = manual ? schedule!.manual : (schedule?.tba?.matches ?? []);
  const current = schedule?.currentMatch ?? null;
  if (list.length === 0 || current === null)
    return { source: "none", teams: new Map(), through: null };
  // On a playoff, every qualification match is over.
  const through =
    current.level === "playoff"
      ? Math.max(0, ...list.filter((m) => m.level === "qual").map((m) => m.number))
      : current.number;
  return {
    source: manual ? "manual-schedule" : "tba-schedule",
    teams: new Map(
      list
        .filter((m) => m.level === "qual" && m.number <= through)
        .map((m) => [m.number, keys([...m.red, ...m.blue])]),
    ),
    through,
  };
}

export function checkV6Alone(inputs: V6AloneInputs): V6AloneReport {
  const eventId = inputs.event._id;
  const range = inputs.matches ?? null;
  const inRange = (n: number) => !range || (n >= range.from && n <= range.to);
  const ofEvent = <T extends { eventId: string; level: string; matchNumber: number }>(
    docs: readonly T[],
  ) => docs.filter((d) => d.eventId === eventId && d.level === "qual" && inRange(d.matchNumber));

  const reference = referenceOf(inputs);
  const expected = [...reference.teams]
    .filter(([n]) => inRange(n))
    .flatMap(([matchNumber, teams]) => teams.map((team) => ({ matchNumber, team })));
  const expectedKeys = new Set(expected.map((r) => robotKey(r.matchNumber, r.team)));

  const recorded = new Set(
    ofEvent(inputs.performances).map((p) => robotKey(p.matchNumber, p.team)),
  );
  const deletedKeys = new Set(ofEvent(inputs.deleted).map((p) => robotKey(p.matchNumber, p.team)));
  const assignments = new Map(
    ofEvent(inputs.assignments).map((a) => [robotKey(a.matchNumber, a.team), a]),
  );

  const finishedWithoutRecord: HeldRobot[] = [];
  const stillHeld: HeldRobot[] = [];
  const notScouted: RobotMatch[] = [];
  const deleted: RobotMatch[] = [];
  for (const robot of expected) {
    const k = robotKey(robot.matchNumber, robot.team);
    if (recorded.has(k)) continue;
    if (deletedKeys.has(k)) {
      deleted.push(robot);
      continue;
    }
    // Whoever ended neither released nor taken back was to scout it: they finished, or hold it.
    const scouting = (assignments.get(k)?.holders ?? []).filter((h) => h.ended === null);
    const finished = scouting.filter((h) => h.until !== null);
    if (finished.length)
      finishedWithoutRecord.push({ ...robot, scouterIds: finished.map((h) => h.scouterId) });
    else if (scouting.length)
      stillHeld.push({ ...robot, scouterIds: scouting.map((h) => h.scouterId) });
    else notScouted.push(robot);
  }

  const matchesChecked = new Set(expected.map((r) => r.matchNumber));
  const notInReference = [
    ...new Map(
      ofEvent(inputs.performances)
        .filter(
          (p) =>
            matchesChecked.has(p.matchNumber) && !expectedKeys.has(robotKey(p.matchNumber, p.team)),
        )
        .map((p) => [
          robotKey(p.matchNumber, p.team),
          { matchNumber: p.matchNumber, team: p.team },
        ]),
    ).values(),
  ];

  for (const list of [finishedWithoutRecord, stillHeld, notScouted, deleted, notInReference])
    list.sort(byMatch);
  return {
    event: inputs.event.code,
    reference: {
      source: reference.source,
      matches: reference.teams.size,
      through: reference.through,
    },
    range,
    expected: expected.length,
    recorded: expected.filter((r) => recorded.has(robotKey(r.matchNumber, r.team))).length,
    finishedWithoutRecord,
    stillHeld,
    notScouted,
    deleted,
    notInReference,
    lostData: finishedWithoutRecord.length > 0 || stillHeld.length > 0,
  };
}
