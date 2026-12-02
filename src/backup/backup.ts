/**
 * Backing up SPOT's database, and restoring a backup into an empty one (#449, ST-15; the file is
 * described in docs/spec/21 §7). Node only: the scripts and the settings page's download use it.
 *
 * A backup is one file, `spot-backup-<time>.json.gz`: every collection SPOT keeps, as relaxed
 * Extended JSON (dates and ids come back as they were), gzipped. The same file comes from
 * `npm run backup`, from the timer on EC2 and from the settings page, and `npm run restore` reads
 * it, or the same file unzipped. It holds scouters' names (SEC-8): never commit one.
 *
 * A database is about 10 MB a season (NF-11), so a backup is built in memory.
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { BSON, type Db, type Document } from "mongodb";
import { ensureCollections } from "@/db/collections";
import { COLLECTIONS, DOCUMENT_KINDS, validateDocument, type DocumentKind } from "@/data/validate";

const { EJSON } = BSON;

export const BACKUP_FORMAT = "spot-backup";
/** Raised when a backup's shape changes, so an older SPOT refuses a file it cannot read. */
export const BACKUP_VERSION = 1;

export interface BackupHeader {
  format: typeof BACKUP_FORMAT;
  version: number;
  /** When it was taken, ISO 8601. */
  createdAt: string;
  /** The SPOT that took it. */
  spot: string;
  /** The database's name, never its address, which holds the password. */
  database: string;
  /** How many documents each collection held. */
  counts: Record<string, number>;
}

export interface Backup extends BackupHeader {
  collections: Record<string, Document[]>;
}

/** SPOT's collections, by kind: what a backup holds and a restore writes. */
const KINDS = new Map<string, DocumentKind>(DOCUMENT_KINDS.map((k) => [COLLECTIONS[k], k]));

/** Every document of every collection SPOT keeps, in `_id` order. */
export async function readBackup(
  db: Db,
  { now = new Date(), spot }: { now?: Date; spot: string },
): Promise<Backup> {
  const collections: Record<string, Document[]> = {};
  const counts: Record<string, number> = {};
  for (const name of KINDS.keys()) {
    collections[name] = await db.collection(name).find({}).sort({ _id: 1 }).toArray();
    counts[name] = collections[name].length;
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: now.toISOString(),
    spot,
    database: db.databaseName,
    counts,
    collections,
  };
}

/** The file's bytes. */
export function encodeBackup(backup: Backup): Buffer {
  return gzipSync(EJSON.stringify(backup, { relaxed: true }));
}

/** A backup from a file's bytes, gzipped or not; throws, saying why, on anything else. */
export function decodeBackup(bytes: Buffer): Backup {
  const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
  let parsed: unknown;
  try {
    parsed = EJSON.parse((gzipped ? gunzipSync(bytes) : bytes).toString("utf8"), {
      relaxed: true,
    });
  } catch {
    throw new Error("This is not a SPOT backup: it is neither JSON nor gzipped JSON.");
  }
  const backup = parsed as Partial<Backup>;
  if (backup?.format !== BACKUP_FORMAT || typeof backup.collections !== "object")
    throw new Error(`This is not a SPOT backup: it has no "format": "${BACKUP_FORMAT}".`);
  if (backup.version !== BACKUP_VERSION)
    throw new Error(
      `This backup is version ${backup.version}, and this SPOT reads version ${BACKUP_VERSION}: ` +
        "restore it with the SPOT that took it, or a newer one.",
    );
  const unknown = Object.keys(backup.collections!).filter((name) => !KINDS.has(name));
  if (unknown.length > 0)
    throw new Error(`This backup has collections this SPOT doesn't know: ${unknown.join(", ")}.`);
  return backup as Backup;
}

/** `spot-backup-2026-12-02T01-15-00Z.json.gz`: sorts by time, and Windows allows it. */
export function backupFileName(at: Date): string {
  return `spot-backup-${at.toISOString().slice(0, 19).replaceAll(":", "-")}Z.json.gz`;
}

const NAME = /^spot-backup-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.json\.gz$/;

/** When a backup was taken, from its file name; null for any other file. */
export function backupTime(name: string): Date | null {
  const m = NAME.exec(name);
  return m ? new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : null;
}

/**
 * The backups to remove from a folder the timer fills (ST-15, decided 2026-12-01): every one from
 * the last `recentHours` stays, and the newest of each of the last `days` days (UTC). Any file
 * that isn't a backup by its name stays.
 */
export function backupsToRemove(
  names: readonly string[],
  now: Date,
  { recentHours = 24, days = 30 }: { recentHours?: number; days?: number } = {},
): string[] {
  const backups = names
    .map((name) => ({ name, at: backupTime(name) }))
    .filter((b): b is { name: string; at: Date } => b.at !== null)
    .sort((a, b) => b.at.getTime() - a.at.getTime());
  const keep = new Set<string>();
  const recent = now.getTime() - recentHours * 3_600_000;
  const oldest = new Date(now);
  oldest.setUTCHours(0, 0, 0, 0);
  oldest.setUTCDate(oldest.getUTCDate() - (days - 1));
  const daysKept = new Set<string>();
  for (const { name, at } of backups) {
    if (at.getTime() >= recent) keep.add(name);
    const day = at.toISOString().slice(0, 10);
    if (at >= oldest && !daysKept.has(day)) {
      daysKept.add(day); // the newest of its day, since they come newest first
      keep.add(name);
    }
  }
  return backups.filter((b) => !keep.has(b.name)).map((b) => b.name);
}

/** What a database holds: each collection with any documents, and how many. */
export async function contents(db: Db): Promise<Record<string, number>> {
  const found: Record<string, number> = {};
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
    if (name.startsWith("system.")) continue;
    const n = await db.collection(name).countDocuments();
    if (n > 0) found[name] = n;
  }
  return found;
}

export type RestoreResult =
  | { ok: true; written: boolean; counts: Record<string, number> }
  | { ok: false; reason: "not-empty"; found: Record<string, number>; message: string }
  | {
      ok: false;
      reason: "invalid";
      invalid: { collection: string; id: string; problem: string }[];
      message: string;
    };

/**
 * Write a backup into an empty database (decided 2026-12-01: never into one that holds anything).
 * Every document is checked against this SPOT's schema first, so a restore that would fail
 * part-way writes nothing. With `dryRun`, it checks and writes nothing.
 */
export async function restoreBackup(
  db: Db,
  backup: Backup,
  { dryRun }: { dryRun: boolean },
): Promise<RestoreResult> {
  const found = await contents(db);
  if (Object.keys(found).length > 0)
    return {
      ok: false,
      reason: "not-empty",
      found,
      message:
        `${db.databaseName} is not empty: it holds ` +
        Object.entries(found)
          .map(([name, n]) => `${n} in ${name}`)
          .join(", ") +
        ". A backup is restored only into an empty database: name a new one in MONGODB_URI.",
    };

  const invalid: { collection: string; id: string; problem: string }[] = [];
  for (const [name, documents] of Object.entries(backup.collections)) {
    const kind = KINDS.get(name)!;
    for (const document of documents) {
      const result = validateDocument(kind, document);
      if (!result.ok)
        invalid.push({
          collection: name,
          id: String(document._id),
          problem: result.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
        });
    }
  }
  if (invalid.length > 0)
    return {
      ok: false,
      reason: "invalid",
      invalid,
      message:
        `${invalid.length} documents don't fit this SPOT's data model, so nothing was written. ` +
        "Restore with the SPOT that took the backup.",
    };

  const counts = Object.fromEntries(
    Object.entries(backup.collections).map(([name, documents]) => [name, documents.length]),
  );
  if (dryRun) return { ok: true, written: false, counts };
  await ensureCollections(db);
  for (const [name, documents] of Object.entries(backup.collections))
    for (let i = 0; i < documents.length; i += 1000)
      await db.collection(name).insertMany(documents.slice(i, i + 1000));
  return { ok: true, written: true, counts };
}
