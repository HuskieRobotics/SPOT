/**
 * The v5 migration into MongoDB (#416; docs/spec/21 §3, replacing ST-10 and ST-11): read v5's
 * database, and write what `migrate` made into v6's.
 *
 * Insert only. A document already there, by `_id`, is left as it is, so the migration can run
 * again, to finish after a failure or to check it, without doubling anything or undoing what
 * admins have done since: a corrected or flagged record keeps its changes, a record an admin
 * deleted (DV-20) is not brought back, and a v5 scouter merged into a student ID (SEC-6a) is not
 * made again. An event whose code v6 already has under another id is not written, nor its records:
 * the report names it.
 */
import {
  BSON,
  MongoBulkWriteError,
  type Collection,
  type Db,
  type Filter,
  type OptionalUnlessRequiredId,
} from "mongodb";
import { eventCollection } from "@/db/events";
import { deletedCollection, performanceCollection } from "@/db/performances";
import { scouterCollection } from "@/db/scouters";
import type { MigrationResult, V5Event, V5Performance } from "./v5-to-v6";

/** v5's collections, which v6's share names with: never migrate a database into itself. */
export const V5_COLLECTIONS = { performances: "teamMatchPerformances", events: "events" } as const;

/**
 * v5's database as `mongoexport` writes it (relaxed extended JSON: `{ $oid }` for ids), which is
 * what `migrate` reads.
 */
export async function readV5Database(
  db: Db,
): Promise<{ performances: V5Performance[]; events: V5Event[] }> {
  const relaxed = async (name: string) =>
    (await db.collection(name).find({}).toArray()).map((d) =>
      BSON.EJSON.serialize(d, { relaxed: true }),
    );
  return {
    performances: (await relaxed(V5_COLLECTIONS.performances)) as unknown as V5Performance[],
    events: (await relaxed(V5_COLLECTIONS.events)) as unknown as V5Event[],
  };
}

export interface Counts {
  /** Written; on a dry run, would be written. */
  written: number;
  /** Already in the database, left as they are. */
  present: number;
}

export interface WriteReport {
  dryRun: boolean;
  events: Counts & {
    /** An event v6 already has under another id: not written, nor its records. */
    conflicts: { code: string; v5Id: string; v6Id: string }[];
  };
  scouters: Counts & {
    /** v5 scouters an admin merged into another (SEC-6a): not made again. */
    merged: string[];
  };
  performances: Counts & {
    /** Deleted by an admin in v6 (DV-20): not brought back. */
    deleted: number;
    /** Left out with their event's conflict. */
    withConflictingEvent: number;
    /** Refused because v6 already has a current record with the same nonce at the event. */
    nonceConflicts: number;
  };
  /**
   * Every v5 record is written, present, deleted, or left out with a reason: here, or by the
   * migration (its report's `leftOut`).
   */
  accountedFor: boolean;
}

const LOOKUP = 1000;
const BATCH = 500;

/** Which of `ids` the collection has. */
async function idsIn<T extends { _id: string }>(
  collection: Collection<T>,
  ids: string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += LOOKUP) {
    const filter = { _id: { $in: ids.slice(i, i + LOOKUP) } } as Filter<T>;
    for (const d of await collection.find(filter, { projection: { _id: 1 } }).toArray())
      found.add(String(d._id));
  }
  return found;
}

/**
 * Insert in batches, unordered. A document that arrived meanwhile (a duplicate `_id`) counts as
 * present; one refused by another unique index (the current nonce) is counted apart.
 */
async function insertNew<T extends { _id: string }>(collection: Collection<T>, documents: T[]) {
  let written = 0;
  let present = 0;
  let otherDuplicates = 0;
  for (let i = 0; i < documents.length; i += BATCH) {
    const batch = documents.slice(i, i + BATCH) as OptionalUnlessRequiredId<T>[];
    try {
      written += (await collection.insertMany(batch, { ordered: false })).insertedCount;
    } catch (error) {
      if (!(error instanceof MongoBulkWriteError)) throw error;
      written += error.result.insertedCount;
      for (const e of [error.writeErrors].flat()) {
        if (e.code !== 11000) throw error;
        if (/index: _id_ /.test(e.errmsg ?? "")) present++;
        else otherDuplicates++;
      }
    }
  }
  return { written, present, otherDuplicates };
}

/** Write what `migrate` made into `db` (whose collections `ensureCollections` has set up). */
export async function writeMigration(
  db: Db,
  result: MigrationResult,
  { dryRun = false }: { dryRun?: boolean } = {},
): Promise<WriteReport> {
  const events = eventCollection(db);
  const scouters = scouterCollection(db);
  const performances = performanceCollection(db);

  // Events: by id; an event v6 has under the same code but another id is a conflict.
  const eventsPresent = await idsIn(
    events,
    result.events.map((e) => e._id),
  );
  const conflicts: WriteReport["events"]["conflicts"] = [];
  const newEvents = [];
  for (const e of result.events) {
    if (eventsPresent.has(e._id)) continue;
    const same = await events.findOne(
      { tenantId: e.tenantId, code: e.code },
      { projection: { _id: 1 } },
    );
    if (same) conflicts.push({ code: e.code, v5Id: e._id, v6Id: same._id });
    else newEvents.push(e);
  }

  // Scouters: by id; an id an admin merged into another scouter stays merged.
  const scoutersPresent = await idsIn(
    scouters,
    result.scouters.map((s) => s._id),
  );
  const merged: string[] = [];
  const newScouters = [];
  for (const s of result.scouters) {
    if (scoutersPresent.has(s._id)) continue;
    const into = await scouters.findOne(
      { tenantId: s.tenantId, aliases: s._id },
      { projection: { _id: 1 } },
    );
    if (into) merged.push(s._id);
    else newScouters.push(s);
  }

  // Records: by id; never one an admin deleted, nor one whose event conflicts.
  const ids = result.performances.map((p) => p._id);
  const recordsPresent = await idsIn(performances, ids);
  const recordsDeleted = await idsIn(deletedCollection(db), ids);
  const conflicted = new Set(conflicts.map((c) => c.v5Id));
  let withConflictingEvent = 0;
  const newRecords = result.performances.filter((p) => {
    if (recordsPresent.has(p._id) || recordsDeleted.has(p._id)) return false;
    if (conflicted.has(p.eventId)) {
      withConflictingEvent++;
      return false;
    }
    return true;
  });

  const report: WriteReport = {
    dryRun,
    events: { written: newEvents.length, present: eventsPresent.size, conflicts },
    scouters: { written: newScouters.length, present: scoutersPresent.size, merged },
    performances: {
      written: newRecords.length,
      present: recordsPresent.size,
      // A delete cut short can leave a record in both; it counts once, as present.
      deleted: [...recordsDeleted].filter((id) => !recordsPresent.has(id)).length,
      withConflictingEvent,
      nonceConflicts: 0,
    },
    accountedFor: false,
  };

  if (!dryRun) {
    const e = await insertNew(events, newEvents);
    const s = await insertNew(scouters, newScouters);
    const p = await insertNew(performances, newRecords);
    report.events.written = e.written;
    report.events.present += e.present;
    report.scouters.written = s.written;
    report.scouters.present += s.present;
    report.performances.written = p.written;
    report.performances.present += p.present;
    report.performances.nonceConflicts = p.otherDuplicates;
  }

  const r = report.performances;
  const { leftOut, v5Performances } = result.report;
  const skipped = leftOut.skippedEvents.reduce((n, e) => n + e.records, 0);
  report.accountedFor =
    r.written +
      r.present +
      r.deleted +
      r.withConflictingEvent +
      r.nonceConflicts +
      leftOut.blank.length +
      leftOut.withoutEvent.length +
      leftOut.outsideSeason.length +
      skipped ===
    v5Performances;
  return report;
}
