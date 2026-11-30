/**
 * Team match performances (docs/spec/21). Reads come in two kinds, so the caller states which
 * view it serves and the private fields are removed here, on the read path (SEC-8), never by
 * the caller.
 */
import type { Db } from "mongodb";
import { assertValidDocument, COLLECTIONS } from "@/data/validate";
import {
  DEFAULT_TENANT,
  PRIVATE_PERFORMANCE_FIELDS,
  type Correction,
  type DeletedPerformance,
  type MatchLevel,
  type ObjectIdHex,
  type PublicPerformance,
  type TeamMatchPerformance,
  type TenantId,
} from "@/data/types";
import type { TeamKey } from "@/data/team";
import { Refusal } from "@/lib/refusal";
import { replaceOrInsert } from "./upsert";

const HIDE_PRIVATE = Object.fromEntries(PRIVATE_PERFORMANCE_FIELDS.map((f) => [f, 0]));

export function performanceCollection(db: Db) {
  return db.collection<TeamMatchPerformance>(COLLECTIONS["team-match-performance"]);
}

export async function insertPerformance(db: Db, performance: TeamMatchPerformance) {
  assertValidDocument("team-match-performance", performance);
  await performanceCollection(db).insertOne({ ...performance });
}

/** An event's performances for anyone: no scouter information (SEC-1, SEC-8). */
export async function publicPerformances(
  db: Db,
  eventId: ObjectIdHex,
  tenantId: TenantId = DEFAULT_TENANT,
): Promise<PublicPerformance[]> {
  return performanceCollection(db)
    .find({ tenantId, eventId }, { projection: HIDE_PRIVATE, sort: { matchNumber: 1, team: 1 } })
    .toArray() as Promise<PublicPerformance[]>;
}

/** An event's performances for an admin page, with the scouter (SEC-5). */
export async function adminPerformances(
  db: Db,
  eventId: ObjectIdHex,
  tenantId: TenantId = DEFAULT_TENANT,
): Promise<TeamMatchPerformance[]> {
  return performanceCollection(db)
    .find({ tenantId, eventId }, { sort: { matchNumber: 1, team: 1 } })
    .toArray();
}

/** An event's records for the edit page (#410, SEC-5): with the scouter, without the actions. */
export type PerformanceSummary = Omit<TeamMatchPerformance, "actions"> & { actionCount: number };

export async function adminPerformanceSummaries(
  db: Db,
  eventId: ObjectIdHex,
  tenantId: TenantId = DEFAULT_TENANT,
): Promise<PerformanceSummary[]> {
  return performanceCollection(db)
    .aggregate<PerformanceSummary>([
      { $match: { tenantId, eventId } },
      { $set: { actionCount: { $size: "$actions" } } },
      { $unset: "actions" },
      { $sort: { submittedAt: -1, _id: 1 } },
    ])
    .toArray();
}

/** One record, for an admin (SEC-5). */
export async function getPerformance(
  db: Db,
  id: ObjectIdHex,
  tenantId: TenantId = DEFAULT_TENANT,
): Promise<TeamMatchPerformance | null> {
  return performanceCollection(db).findOne({ _id: id, tenantId });
}

export function deletedCollection(db: Db) {
  return db.collection<DeletedPerformance>(COLLECTIONS["deleted-performance"]);
}

/**
 * Delete a record (AD-15, DV-20): it is kept, whole, in `deletedPerformances`, then removed. Run
 * again after a failure between the two, it finishes the job.
 */
export async function moveToDeleted(db: Db, record: TeamMatchPerformance, deletedAt: number) {
  const deleted: DeletedPerformance = { ...record, deletedAt };
  assertValidDocument("deleted-performance", deleted);
  await replaceOrInsert(
    deletedCollection(db),
    { _id: record._id, tenantId: record.tenantId },
    { ...deleted },
  );
  await performanceCollection(db).deleteOne({ _id: record._id, tenantId: record.tenantId });
}

/** Whether a record with this nonce was deleted at the event (DV-20). */
export async function wasDeleted(
  db: Db,
  eventId: ObjectIdHex,
  nonce: string,
  tenantId: TenantId = DEFAULT_TENANT,
): Promise<boolean> {
  return (
    (await deletedCollection(db).countDocuments({ tenantId, eventId, nonce }, { limit: 1 })) > 0
  );
}

/** The stored record with this nonce, superseded or not (DV-18: a record arrives once). */
export async function performanceByNonce(
  db: Db,
  eventId: ObjectIdHex,
  nonce: string,
  tenantId: TenantId = DEFAULT_TENANT,
) {
  return performanceCollection(db).findOne({ tenantId, eventId, nonce });
}

/** Every record for one robot in one match, superseded included (RT-14a, RT-35). */
export async function robotPerformances(
  db: Db,
  eventId: ObjectIdHex,
  level: MatchLevel,
  matchNumber: number,
  team: TeamKey,
  tenantId: TenantId = DEFAULT_TENANT,
): Promise<TeamMatchPerformance[]> {
  return performanceCollection(db).find({ tenantId, eventId, level, matchNumber, team }).toArray();
}

/** What a correction cannot be saved without: the collection's validator knowing `correctedFrom`. */
export const SCHEMA_OUT_OF_DATE =
  "The database does not accept corrected records yet: its schema is out of date, because SPOT's database user may not update it. Give the user the dbAdmin role (Atlas, Database Access), then restart SPOT.";

/**
 * Move a record to another match or team (#414): an admin's correction. `correctedFrom` is what
 * it said as it arrived (DV-21), or null when it is moved back there.
 */
export async function moveRecord(
  db: Db,
  id: ObjectIdHex,
  change: Pick<TeamMatchPerformance, "level" | "matchNumber" | "team" | "superseded"> & {
    correctedFrom: Correction | null;
  },
  tenantId: TenantId = DEFAULT_TENANT,
) {
  const { correctedFrom, ...moved } = change;
  try {
    await performanceCollection(db).updateOne(
      { _id: id, tenantId },
      correctedFrom
        ? { $set: { ...moved, correctedFrom } }
        : { $set: moved, $unset: { correctedFrom: "" } },
    );
  } catch (error) {
    // 121: the validator refused it. An older one, which a user without dbAdmin cannot update.
    if ((error as { code?: number }).code === 121)
      throw new Refusal(503, "schema-out-of-date", SCHEMA_OUT_OF_DATE);
    throw error;
  }
}

/** Mark a record superseded or current, or flag it (DV-7, BL-208). */
export async function updatePerformance(
  db: Db,
  id: ObjectIdHex,
  change: Partial<Pick<TeamMatchPerformance, "superseded" | "flag">>,
  tenantId: TenantId = DEFAULT_TENANT,
) {
  await performanceCollection(db).updateOne({ _id: id, tenantId }, { $set: change });
}
