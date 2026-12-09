/**
 * Comparing a parallel run (#484, docs/spec/21 §8): the same matches scouted on the legacy app
 * (v5, or v4.2.0 for 2025) and on v6, to show whether v6 lost data before the cutover (document
 * 17, Phase 6).
 *
 * Pure: it reads documents and returns a report, so it is tested on generated data and the CLI
 * (`scripts/parallel-compare.ts`) only reads the two databases. The legacy records go through
 * the migration's transforms in memory, so both sides have v6's shape; nothing is written.
 *
 * v6 lost data (decided 2026-12-09) when either:
 *  - a match and robot the legacy app has a record for has none in v6, and an admin didn't
 *    delete it there; or
 *  - a v6 scouter finished a robot's match and no record of it reached v6's server.
 * The analysis values are shown side by side but never decide it: two scouters watching the
 * same robot never record exactly the same.
 *
 * The values are compared like with like. A legacy id says which shift an action fell in only
 * when the scouter had chosen the shift's kind (docs/spec/21 §2), and v6 always records it, so
 * v6's records are analyzed as the legacy app would have stored them: through its shape and
 * back through the migration. Otherwise every game with segments would differ by period for
 * reasons that are not scouting. Coverage and action counts use v6's records as they are.
 */
import { runAnalysis, type AnalysisInputs } from "@/analysis/dashboard";
import type { AnalysisPipelineConfig, MatchScoutingConfig } from "@/config/types";
import { compareTeamKeys, teamSuffix, type TeamKey } from "@/data/team";
import type {
  Assignment,
  DeletedPerformance,
  MatchLevel,
  SpotEvent,
  TeamMatchPerformance,
} from "@/data/types";
import { toLegacyPerformance } from "@/generate/synthetic";
import { migrate, type V5Event, type V5Performance } from "@/migrate/v5-to-v6";

export interface ParallelInputs {
  matchScouting: MatchScoutingConfig;
  pipeline: AnalysisPipelineConfig;
  /** The legacy app's records and events, as `mongoexport` writes them. */
  legacy: { performances: V5Performance[]; events: V5Event[]; eventCode: string };
  /** v6's documents for the event. Others are ignored. */
  v6: {
    event: SpotEvent;
    performances: readonly TeamMatchPerformance[];
    deleted: readonly DeletedPerformance[];
    assignments: readonly Assignment[];
    /** The event's TBA data, used for both sides' analysis, or null. */
    tba: AnalysisInputs["tba"];
  };
  /** Only qualification matches from..to, inclusive. Default: every qualification match. */
  matches?: { from: number; to: number };
}

/** One robot in one match. The legacy app records no level, so the comparison is of `qual`. */
export interface RobotMatch {
  matchNumber: number;
  team: TeamKey;
}

export interface CountDifference {
  /** A button's id. */
  id: string;
  legacy: number;
  v6: number;
}

/** A robot in a match both apps have a record for: each one's actions, by button. */
export interface RecordPair extends RobotMatch {
  legacyActions: number;
  v6Actions: number;
  /** Buttons pressed a different number of times; empty when the two agree. */
  differences: CountDifference[];
}

/** A robot in a match that a v6 scouter held, with no record of it on v6's server. */
export interface HeldRobot extends RobotMatch {
  scouterIds: string[];
}

export interface ValueSummary {
  /** A team value the pipeline wrote, such as `averages.coral`. */
  path: string;
  /** Teams with a number on both sides. */
  teams: number;
  /** Of those, the teams whose two numbers are the same. */
  equal: number;
  /** The mean of |legacy − v6| over those teams. */
  meanDifference: number;
  /** The team whose two numbers are furthest apart, or null when none differ. */
  largest: { team: TeamKey; legacy: number; v6: number } | null;
}

export interface TeamValues {
  team: TeamKey;
  /** Each number the pipeline wrote, by path; null where a side has none (No Data). */
  values: Record<string, { legacy: number | null; v6: number | null }>;
}

export interface ParallelReport {
  event: { legacy: string; v6: string };
  matches: { from: number; to: number } | null;
  legacy: {
    /** Records of the event in the range, after the migration. */
    records: number;
    /** Robots in matches they cover: fewer when a robot was scouted twice. */
    robots: number;
    /** The event's records the migration can't place: no match or no robot (#416). */
    blank: number;
  };
  v6: {
    /** Qualification records of the event in the range, superseded ones included. */
    records: number;
    robots: number;
    /** Playoff records, not compared: the legacy app records playoffs as qualifications. */
    playoffs: number;
    /** Robots such as 1741B, which the legacy app can't store (BL-308): left out of the values. */
    suffixed: number;
  };
  /** Robots in matches both apps have a record for. */
  both: RecordPair[];
  /** In the legacy app's data and not in v6's: lost. */
  missingInV6: RobotMatch[];
  /** In the legacy app's data, and deleted from v6's by an admin (DV-20): not lost. */
  deletedInV6: RobotMatch[];
  /** In v6's data and not in the legacy app's: the legacy app's loss, not v6's. */
  missingInLegacy: RobotMatch[];
  /** A v6 scouter finished the match, and no record reached the server: lost. */
  finishedWithoutRecord: HeldRobot[];
  /** Still held when the data was read, with no record yet: not counted as lost. */
  stillHeld: HeldRobot[];
  /** The analysis, value by value, over teams both sides have. */
  values: ValueSummary[];
  teams: TeamValues[];
  /** Whether v6 lost data, by the rule above. */
  lostData: boolean;
}

/** One robot in one qualification match, as a map key. */
export const robotKey = (matchNumber: number, team: TeamKey) => `${matchNumber}:${team}`;
export const byMatch = (a: RobotMatch, b: RobotMatch) =>
  a.matchNumber - b.matchNumber || compareTeamKeys(a.team, b.team);

/** The record the analysis uses for a robot in a match: the one not superseded, else the latest. */
function winner(records: readonly TeamMatchPerformance[]): TeamMatchPerformance {
  return (
    records.find((r) => !r.superseded) ??
    [...records].sort((a, b) => b.submittedAt - a.submittedAt)[0]
  );
}

function countActions(record: TeamMatchPerformance): Map<string, number> {
  const counts = new Map<string, number>();
  for (const a of record.actions) counts.set(a.id, (counts.get(a.id) ?? 0) + 1);
  return counts;
}

function pair(legacy: TeamMatchPerformance, v6: TeamMatchPerformance): RecordPair {
  const l = countActions(legacy);
  const s = countActions(v6);
  const differences = [...new Set([...l.keys(), ...s.keys()])]
    .sort()
    .map((id) => ({ id, legacy: l.get(id) ?? 0, v6: s.get(id) ?? 0 }))
    .filter((d) => d.legacy !== d.v6);
  return {
    matchNumber: v6.matchNumber,
    team: v6.team,
    legacyActions: legacy.actions.length,
    v6Actions: v6.actions.length,
    differences,
  };
}

/** Every number in a team's data, by dotted path. Lists are per-match series: left out. */
function numbers(value: unknown, path = "", out = new Map<string, number | null>()) {
  if (typeof value === "number") out.set(path, Number.isFinite(value) ? value : null);
  else if (value !== null && typeof value === "object" && !Array.isArray(value))
    for (const [k, v] of Object.entries(value)) numbers(v, path ? `${path}.${k}` : k, out);
  return out;
}

function compareValues(
  legacy: Record<TeamKey, Record<string, unknown>>,
  v6: Record<TeamKey, Record<string, unknown>>,
): { values: ValueSummary[]; teams: TeamValues[] } {
  const teamKeys = [...new Set([...Object.keys(legacy), ...Object.keys(v6)])].sort(compareTeamKeys);
  const teams: TeamValues[] = teamKeys.map((team) => {
    const l = numbers(legacy[team] ?? {});
    const s = numbers(v6[team] ?? {});
    const values: TeamValues["values"] = {};
    for (const path of [...new Set([...l.keys(), ...s.keys()])].sort())
      values[path] = { legacy: l.get(path) ?? null, v6: s.get(path) ?? null };
    return { team, values };
  });

  const paths = [...new Set(teams.flatMap((t) => Object.keys(t.values)))].sort();
  const values = paths.map((path): ValueSummary => {
    let compared = 0;
    let equal = 0;
    let total = 0;
    let largest: ValueSummary["largest"] = null;
    for (const t of teams) {
      const v = t.values[path];
      if (v?.legacy == null || v.v6 == null) continue;
      compared++;
      const difference = Math.abs(v.legacy - v.v6);
      if (difference === 0) equal++;
      total += difference;
      if (difference > 0 && (!largest || difference > Math.abs(largest.legacy - largest.v6)))
        largest = { team: t.team, legacy: v.legacy, v6: v.v6 };
    }
    return {
      path,
      teams: compared,
      equal,
      meanDifference: compared ? total / compared : 0,
      largest,
    };
  });
  return { values, teams };
}

export function compareParallel(inputs: ParallelInputs): ParallelReport {
  const { matchScouting, pipeline, legacy, v6 } = inputs;
  const range = inputs.matches ?? null;
  const inRange = (level: MatchLevel, matchNumber: number) =>
    level === "qual" && (!range || (matchNumber >= range.from && matchNumber <= range.to));

  // ---- the legacy app's records of the event, migrated in memory
  const codes = legacy.events.map((e) => e.code);
  if (!codes.includes(legacy.eventCode))
    throw new Error(
      `The legacy app's data has no event ${legacy.eventCode}. Its events: ${codes.join(", ")}`,
    );
  const migrated = migrate(
    { performances: legacy.performances, events: legacy.events },
    { config: matchScouting, skipEvents: codes.filter((c) => c !== legacy.eventCode) },
  );
  const legacyRecords = migrated.performances.filter((p) => inRange(p.level, p.matchNumber));

  // ---- v6's records of the event
  const eventId = v6.event._id;
  const ofEvent = <T extends { eventId: string }>(docs: readonly T[]) =>
    docs.filter((d) => d.eventId === eventId);
  const v6Event = ofEvent(v6.performances);
  const v6Records = v6Event.filter((p) => inRange(p.level, p.matchNumber));
  const deleted = new Set(
    ofEvent(v6.deleted)
      .filter((p) => inRange(p.level, p.matchNumber))
      .map((p) => robotKey(p.matchNumber, p.team)),
  );

  const group = (records: readonly TeamMatchPerformance[]) =>
    Map.groupBy(records, (p) => robotKey(p.matchNumber, p.team));
  const legacyBy = group(legacyRecords);
  const v6By = group(v6Records);
  const robot = (records: TeamMatchPerformance[]): RobotMatch => ({
    matchNumber: records[0].matchNumber,
    team: records[0].team,
  });

  const both: RecordPair[] = [];
  const missingInV6: RobotMatch[] = [];
  const deletedInV6: RobotMatch[] = [];
  for (const [k, records] of legacyBy) {
    const ours = v6By.get(k);
    if (ours) both.push(pair(winner(records), winner(ours)));
    else (deleted.has(k) ? deletedInV6 : missingInV6).push(robot(records));
  }
  const missingInLegacy = [...v6By]
    .filter(([k]) => !legacyBy.has(k))
    .map(([, records]) => robot(records));

  // ---- robots a v6 scouter held, with no record on the server
  const finishedWithoutRecord: HeldRobot[] = [];
  const stillHeld: HeldRobot[] = [];
  for (const a of ofEvent(v6.assignments)) {
    const k = robotKey(a.matchNumber, a.team);
    if (!inRange(a.level, a.matchNumber) || v6By.has(k) || deleted.has(k)) continue;
    // Whoever ended neither released nor taken back was to scout it: they finished, or hold it.
    const scouting = a.holders.filter((h) => h.ended === null);
    const finished = scouting.filter((h) => h.until !== null);
    const held = { matchNumber: a.matchNumber, team: a.team };
    if (finished.length)
      finishedWithoutRecord.push({ ...held, scouterIds: finished.map((h) => h.scouterId) });
    else if (scouting.length)
      stillHeld.push({ ...held, scouterIds: scouting.map((h) => h.scouterId) });
  }

  // ---- the analysis on each side, with the same configuration and TBA data
  const analyze = (records: readonly TeamMatchPerformance[]) =>
    runAnalysis({ performances: records, tba: v6.tba, pipeline, matchScouting }).dataset.teams;
  const storable = [...v6By.values()].map(winner).filter((p) => !teamSuffix(p.team));
  const v6AsLegacy = migrate(
    {
      performances: storable.map((p) => toLegacyPerformance(matchScouting, p)) as V5Performance[],
      events: [{ _id: { $oid: eventId }, code: v6.event.code }],
    },
    { config: matchScouting },
  ).performances;
  const { values, teams } = compareValues(analyze(legacyRecords), analyze(v6AsLegacy));

  for (const list of [both, missingInV6, deletedInV6, missingInLegacy]) list.sort(byMatch);
  finishedWithoutRecord.sort(byMatch);
  stillHeld.sort(byMatch);

  return {
    event: { legacy: legacy.eventCode, v6: v6.event.code },
    matches: range,
    legacy: {
      records: legacyRecords.length,
      robots: legacyBy.size,
      blank: migrated.report.leftOut.blank.filter((b) => b.event === legacy.eventCode).length,
    },
    v6: {
      records: v6Records.length,
      robots: v6By.size,
      playoffs: v6Event.filter((p) => p.level === "playoff").length,
      suffixed: [...v6By.values()].filter((records) => teamSuffix(records[0].team)).length,
    },
    both,
    missingInV6,
    deletedInV6,
    missingInLegacy,
    finishedWithoutRecord,
    stillHeld,
    values,
    teams,
    lostData: missingInV6.length > 0 || finishedWithoutRecord.length > 0,
  };
}
