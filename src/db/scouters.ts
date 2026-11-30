/**
 * Scouters, keyed by student ID (SEC-6). Every read here returns full names, so only admin
 * pages and the roster (#356) may call it; public views show no scouter information (SEC-8).
 */
import type { Db } from "mongodb";
import { assertValidDocument, COLLECTIONS } from "@/data/validate";
import { DEFAULT_TENANT, type Scouter, type TenantId } from "@/data/types";
import { replaceOrInsert } from "./upsert";

export function scouterCollection(db: Db) {
  return db.collection<Scouter>(COLLECTIONS.scouter);
}

/** Create the scouter, or replace the record with that student ID. */
export async function saveScouter(db: Db, scouter: Scouter): Promise<void> {
  assertValidDocument("scouter", scouter);
  await replaceOrInsert(
    scouterCollection(db),
    { _id: scouter._id, tenantId: scouter.tenantId },
    { ...scouter },
  );
}

export async function getScouter(db: Db, id: string, tenantId: TenantId = DEFAULT_TENANT) {
  return scouterCollection(db).findOne({ _id: id, tenantId });
}

/**
 * The scouter a student ID names: their own record, or the one it was merged into (SEC-6a,
 * #414). A device that signed in before a merge keeps sending the old ID; it still finds them.
 */
export async function findScouter(db: Db, id: string, tenantId: TenantId = DEFAULT_TENANT) {
  return (
    (await getScouter(db, id, tenantId)) ??
    (await scouterCollection(db).findOne({ tenantId, aliases: id }))
  );
}

/** The roster, by name. */
export async function listScouters(db: Db, tenantId: TenantId = DEFAULT_TENANT) {
  return scouterCollection(db)
    .find({ tenantId }, { sort: { displayName: 1 } })
    .toArray();
}

/** A name as typed: no spaces at either end, single spaces between words. */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

export type AddScouterResult =
  | { status: "created"; scouter: Scouter }
  /** The student ID was already on the roster under this name (ignoring case). */
  | { status: "exists"; scouter: Scouter }
  /** The student ID was already on the roster under another name; the record is unchanged. */
  | { status: "conflict"; scouter: Scouter };

/**
 * Add a scouter who signed in with "I'm not on the list" (SEC-7), keyed by the student ID they
 * typed, so a device can do it offline and send it later. An ID already on the roster is never
 * renamed by a device: a typo would otherwise rename someone else. An admin corrects names.
 */
export async function addScouter(
  db: Db,
  input: { id: string; name: string; now?: number; tenantId?: TenantId },
): Promise<AddScouterResult> {
  const tenantId = input.tenantId ?? DEFAULT_TENANT;
  const scouter: Scouter = {
    _id: input.id,
    tenantId,
    displayName: normalizeName(input.name),
    aliases: [],
    legacy: false,
    createdAt: input.now ?? Date.now(),
  };
  assertValidDocument("scouter", scouter);
  // An ID merged into another record stays that scouter (SEC-6a): adding it again would undo
  // the merge.
  const merged = await scouterCollection(db).findOne({ tenantId, aliases: input.id });
  if (merged) {
    const same = merged.displayName.toLowerCase() === scouter.displayName.toLowerCase();
    return { status: same ? "exists" : "conflict", scouter: merged };
  }
  try {
    await scouterCollection(db).insertOne({ ...scouter });
    return { status: "created", scouter };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const existing = (await getScouter(db, input.id, tenantId))!;
    const same = existing.displayName.toLowerCase() === scouter.displayName.toLowerCase();
    return { status: same ? "exists" : "conflict", scouter: existing };
  }
}

/**
 * The roster a device picks from (SEC-7): student IDs and names, by name. Records rebuilt from
 * v5 data are left out; their IDs are old concatenated names, not student IDs.
 */
export async function rosterFor(db: Db, tenantId: TenantId = DEFAULT_TENANT) {
  const scouters = await scouterCollection(db)
    .find({ tenantId, legacy: false }, { sort: { displayName: 1 }, projection: { displayName: 1 } })
    .toArray();
  return scouters.map((s) => ({ id: s._id, name: s.displayName }));
}

/**
 * Correct a scouter's name (SEC-6a): an admin fixes a name misspelled at "I'm not on the list".
 * Only this record changes; performances hold the student ID, so no scouting data is rewritten.
 * Null if there is no such scouter.
 */
export async function renameScouter(
  db: Db,
  id: string,
  name: string,
  tenantId: TenantId = DEFAULT_TENANT,
): Promise<Scouter | null> {
  return scouterCollection(db).findOneAndUpdate(
    { _id: id, tenantId },
    { $set: { displayName: normalizeName(name) } },
    { returnDocument: "after" },
  );
}

/**
 * Names by student ID, for the admin page's scouter cards and the edit page (SEC-8: admins only).
 * An ID merged into another record has that record's name (SEC-6, #414): names are resolved when
 * read, so no record is rewritten.
 */
export async function namesOf(
  db: Db,
  ids: string[],
  tenantId: TenantId = DEFAULT_TENANT,
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const found = await scouterCollection(db)
    .find(
      { tenantId, $or: [{ _id: { $in: ids } }, { aliases: { $in: ids } }] },
      { projection: { displayName: 1, aliases: 1 } },
    )
    .toArray();
  const names = new Map<string, string>();
  for (const s of found) for (const alias of s.aliases) names.set(alias, s.displayName);
  for (const s of found) names.set(s._id, s.displayName); // an ID's own record comes first
  return new Map(ids.flatMap((id) => (names.has(id) ? [[id, names.get(id)!] as const] : [])));
}

/** Every scouter, for merging (SEC-6a): records rebuilt from v5 data too, by name. */
export async function allScouters(db: Db, tenantId: TenantId = DEFAULT_TENANT) {
  const scouters = await listScouters(db, tenantId);
  return scouters.map((s) => ({
    id: s._id,
    name: s.displayName,
    legacy: s.legacy,
    aliases: s.aliases,
  }));
}

export type MergeResult =
  | { status: "merged"; scouter: Scouter }
  /** No scouter with that ID; it may be an alias already. */
  | { status: "missing"; id: string }
  | { status: "same" }
  /** A scouter with a student ID would disappear from the roster into a v5 record. */
  | { status: "keep-legacy" };

/**
 * Merge a scouter added twice under two IDs (SEC-6, SEC-6a, #414): `mergeId` and its aliases
 * become aliases of `keepId`, and its record goes. Records keep the ID they were scouted under,
 * and are named through the alias, so no record is rewritten. Not undone here.
 */
export async function mergeScouters(
  db: Db,
  keepId: string,
  mergeId: string,
  tenantId: TenantId = DEFAULT_TENANT,
): Promise<MergeResult> {
  if (keepId === mergeId) return { status: "same" };
  const [keep, merge] = await Promise.all([
    getScouter(db, keepId, tenantId),
    getScouter(db, mergeId, tenantId),
  ]);
  if (!keep) return { status: "missing", id: keepId };
  if (!merge) return { status: "missing", id: mergeId };
  if (keep.legacy && !merge.legacy) return { status: "keep-legacy" };
  const aliases = [...new Set([...keep.aliases, merge._id, ...merge.aliases])];
  const scouter: Scouter = { ...keep, aliases };
  assertValidDocument("scouter", scouter);
  await scouterCollection(db).updateOne({ _id: keepId, tenantId }, { $set: { aliases } });
  await scouterCollection(db).deleteOne({ _id: mergeId, tenantId });
  return { status: "merged", scouter };
}
