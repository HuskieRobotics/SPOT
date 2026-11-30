/**
 * Removing the positions a scouter's device recorded wrongly (AD-26, F-31, #434).
 *
 * v5's field map could measure every tap on one device too far down the picture (F-31), so the
 * heatmap drew that scouter's spots off the field. Only the heatmap reads positions, so this
 * removes the stored position from each action in that scouter's records at one event, and
 * leaves the actions, and the rest of each record, as they are: every count stays.
 *
 * A scouter merged into another (SEC-6a) keeps their records under their old id, so the
 * scouter's aliases count as theirs. Superseded records are included, so nothing keeps a
 * wrong position. Running it again finds nothing more to remove.
 */
import type { Db } from "mongodb";
import { DEFAULT_TENANT, type Action, type TenantId } from "@/data/types";
import { eventCollection } from "@/db/events";
import { performanceCollection } from "@/db/performances";
import { findScouter } from "@/db/scouters";

export interface PositionsReport {
  dryRun: boolean;
  /** The scouter's id, and those merged into it. */
  scouterIds: string[];
  /** The scouter's records at the event that hold a position, by match. */
  records: { id: string; matchNumber: number; team: string; positions: number }[];
  /** Positions removed; on a dry run, those that would be. */
  positions: number;
}

export type ClearPositionsResult =
  | { ok: true; report: PositionsReport }
  | { ok: false; reason: "no-event" | "no-scouter"; message: string };

const hasPosition = (action: Action) => action.other?.pos !== undefined;

/** The action without its position; `other` goes too when the position was all it held. */
export function withoutPosition(action: Action): Action {
  if (!hasPosition(action)) return action;
  const other = { ...action.other };
  delete other.pos;
  const result: Action = { ...action, other };
  if (Object.keys(other).length === 0) delete result.other;
  return result;
}

export async function clearPositions(
  db: Db,
  target: { eventCode: string; scouterId: string; tenantId?: TenantId },
  { dryRun = true }: { dryRun?: boolean } = {},
): Promise<ClearPositionsResult> {
  const tenantId = target.tenantId ?? DEFAULT_TENANT;
  const event = await eventCollection(db).findOne({ tenantId, code: target.eventCode });
  if (!event)
    return {
      ok: false,
      reason: "no-event",
      message: `There is no event ${target.eventCode}. The analysis page lists the events.`,
    };
  const scouter = await findScouter(db, target.scouterId, tenantId);
  if (!scouter)
    return {
      ok: false,
      reason: "no-scouter",
      message: `There is no scouter ${target.scouterId}. The edit page lists the scouters.`,
    };

  const scouterIds = [scouter._id, ...scouter.aliases];
  const performances = performanceCollection(db);
  const found = await performances
    .find(
      { tenantId, eventId: event._id, scouterId: { $in: scouterIds } },
      { sort: { matchNumber: 1, team: 1 } },
    )
    .toArray();

  const report: PositionsReport = { dryRun, scouterIds, records: [], positions: 0 };
  for (const record of found) {
    const positions = record.actions.filter(hasPosition).length;
    if (positions === 0) continue;
    report.records.push({
      id: record._id,
      matchNumber: record.matchNumber,
      team: record.team,
      positions,
    });
    report.positions += positions;
    if (!dryRun)
      await performances.updateOne(
        { _id: record._id, tenantId },
        { $set: { actions: record.actions.map(withoutPosition) } },
      );
  }
  return { ok: true, report };
}
