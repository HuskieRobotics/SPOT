/**
 * The edit page's records (#410, #414; document 07 AD-10 to AD-13, AD-16): what each row shows,
 * the filters, the count of each action, and the robots nobody scouted. Pure, so it is tested
 * without a server or a browser.
 */
import type { PerformanceSummary } from "@/db/performances";
import type {
  Action,
  Coverage,
  Flag,
  MatchLevel,
  MatchRef,
  PerformanceSource,
  ScheduledMatch,
} from "@/data/types";
import { toTeamKey, type TeamKey } from "@/data/team";
import { matchLabel } from "@/schedule/labels";

export type Alliance = "red" | "blue";

/** One record on the edit page. Admins only: it names the scouter (SEC-5, SEC-8). */
export interface EditRow {
  id: string;
  level: MatchLevel;
  matchNumber: number;
  /** "Qual 12", "Playoff 5", "Final 2" (RT-22a). */
  match: string;
  team: TeamKey;
  /** The robot's alliance in that match, from the schedule; null when the schedule lacks it. */
  alliance: Alliance | null;
  scouterId: string | null;
  /** The scouter's name, or null for a record with no scouter or an id not on the roster. */
  scouterName: string | null;
  source: PerformanceSource;
  submittedAt: number;
  coverage: Coverage;
  superseded: boolean;
  flag: Flag;
  actionCount: number;
  /** What the record said as it arrived, when an admin corrected its match or team (#414). */
  correctedFrom: { match: string; team: TeamKey; at: number } | null;
}

/** Newest first (AD-11), each with its scouter's name and its alliance (AD-12). */
export function editRows(
  records: readonly PerformanceSummary[],
  names: ReadonlyMap<string, string>,
  matches: readonly ScheduledMatch[],
): EditRow[] {
  const alliance = (r: PerformanceSummary): Alliance | null => {
    const m = matches.find((x) => x.level === r.level && x.number === r.matchNumber);
    if (m?.red.includes(r.team)) return "red";
    if (m?.blue.includes(r.team)) return "blue";
    return null;
  };
  const keyOf = (level: MatchLevel, number: number) =>
    matches.find((x) => x.level === level && x.number === number)?.key;
  const key = (r: PerformanceSummary) => keyOf(r.level, r.matchNumber);
  return records
    .map((r) => ({
      id: r._id,
      level: r.level,
      matchNumber: r.matchNumber,
      match: matchLabel(r.level, r.matchNumber, key(r)),
      team: r.team,
      alliance: alliance(r),
      scouterId: r.scouterId,
      scouterName: r.scouterId === null ? null : (names.get(r.scouterId) ?? null),
      source: r.source,
      submittedAt: r.submittedAt,
      coverage: r.coverage,
      superseded: r.superseded,
      flag: r.flag,
      actionCount: r.actionCount,
      correctedFrom: r.correctedFrom
        ? {
            match: matchLabel(
              r.correctedFrom.level,
              r.correctedFrom.matchNumber,
              keyOf(r.correctedFrom.level, r.correctedFrom.matchNumber),
            ),
            team: r.correctedFrom.team,
            at: r.correctedFrom.at,
          }
        : null,
    }))
    .sort((a, b) => b.submittedAt - a.submittedAt || a.id.localeCompare(b.id));
}

export interface EditFilters {
  /** Part of the scouter's name or student ID, in any case. */
  scouter: string;
  /** A match number: Qual 12 and Playoff 12 both match "12". */
  match: string;
  /** A team as an admin types it: "3061", "frc3061", "2338b". */
  team: string;
}

export const NO_FILTERS: EditFilters = { scouter: "", match: "", team: "" };

/** AD-11: the rows every filter typed matches. A filter left empty matches every row. */
export function filterRows(rows: readonly EditRow[], filters: EditFilters): EditRow[] {
  const scouter = filters.scouter.trim().toLowerCase();
  const match = filters.match.trim();
  const team = filters.team.trim();
  const teamKey = team === "" ? null : toTeamKey(team);
  return rows.filter(
    (r) =>
      (scouter === "" ||
        (r.scouterName ?? "").toLowerCase().includes(scouter) ||
        (r.scouterId ?? "").toLowerCase().includes(scouter)) &&
      (match === "" || String(r.matchNumber) === match.replace(/^0+(?=\d)/, "")) &&
      (team === "" || r.team === teamKey),
  );
}

/** A robot the schedule puts in a match that has no record (AD-16). */
export interface UnscoutedRow {
  level: MatchLevel;
  matchNumber: number;
  match: string;
  team: TeamKey;
  alliance: Alliance;
}

const LEVELS: readonly MatchLevel[] = ["qual", "playoff"];
const inOrder = (a: MatchRef, b: MatchRef) =>
  LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || a.number - b.number;

/**
 * AD-16 (#414): each robot the schedule puts in a match with no record for it, latest match
 * first, for every match up to the furthest one reached: the current match, or the last match
 * with a record, whichever comes later. Later matches have not been played. A match with no
 * record at all is listed too; v5 listed only matches that had some record.
 */
export function unscoutedRows(
  records: readonly Pick<PerformanceSummary, "level" | "matchNumber" | "team">[],
  matches: readonly ScheduledMatch[],
  current: MatchRef | null,
): UnscoutedRow[] {
  const scouted = new Set(records.map((r) => `${r.level}:${r.matchNumber}:${r.team}`));
  const reached = [
    ...(current ? [current] : []),
    ...records.map((r) => ({ level: r.level, number: r.matchNumber })),
  ]
    .sort(inOrder)
    .at(-1);
  if (!reached) return [];
  const rows: UnscoutedRow[] = [];
  for (const m of [...matches].sort(inOrder)) {
    if (inOrder(m, reached) > 0) break;
    for (const alliance of ["red", "blue"] as const)
      for (const team of m[alliance])
        if (team !== null && !scouted.has(`${m.level}:${m.number}:${team}`))
          rows.push({
            level: m.level,
            matchNumber: m.number,
            match: matchLabel(m.level, m.number, m.key),
            team,
            alliance,
          });
  }
  return rows.reverse();
}

/**
 * AD-16 under the same filters as the records: the match and the team. A robot nobody scouted
 * has no scouter, so a scouter typed in the filter matches none of them.
 */
export function filterUnscouted(
  rows: readonly UnscoutedRow[],
  filters: EditFilters,
): UnscoutedRow[] {
  if (filters.scouter.trim() !== "") return [];
  const match = filters.match.trim();
  const team = filters.team.trim();
  const teamKey = team === "" ? null : toTeamKey(team);
  return rows.filter(
    (r) =>
      (match === "" || String(r.matchNumber) === match.replace(/^0+(?=\d)/, "")) &&
      (team === "" || r.team === teamKey),
  );
}

/** A match a record can be moved to (#414): its name and its robots by alliance. */
export interface MatchChoice {
  level: MatchLevel;
  number: number;
  match: string;
  red: TeamKey[];
  blue: TeamKey[];
}

/** The schedule's matches, in order, for correcting a record's match or team (#414). */
export function matchChoices(matches: readonly ScheduledMatch[]): MatchChoice[] {
  return [...matches].sort(inOrder).map((m) => ({
    level: m.level,
    number: m.number,
    match: matchLabel(m.level, m.number, m.key),
    red: m.red.filter((t): t is TeamKey => t !== null),
    blue: m.blue.filter((t): t is TeamKey => t !== null),
  }));
}

/** AD-13: each action id with how many times it was pressed, in the order first pressed. */
export function actionCounts(actions: readonly Pick<Action, "id">[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const a of actions) counts.set(a.id, (counts.get(a.id) ?? 0) + 1);
  return [...counts];
}

/** How a record reached the server, in words. */
export const SOURCE_LABELS: Record<PerformanceSource, string> = {
  app: "Sent from a phone",
  qr: "Scanned from a QR code",
  import: "Imported from v5",
};
