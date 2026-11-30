/**
 * The v5 migration into MongoDB (#416; docs/spec/21 §3, ST-10, ST-11, T-5), on the in-memory
 * MongoDB with the real v5 exports the oracle uses (tools/oracle/fixtures/db): migrate, migrate
 * again, nothing doubled, the report's counts right, and nothing admins did since undone.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BSON, type Db } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MatchScoutingConfig } from "@/config/types";
import { COLLECTIONS } from "@/data/validate";
import { ensureCollections } from "@/db/collections";
import { createEvent, eventCollection } from "@/db/events";
import {
  deletedCollection,
  getPerformance,
  moveToDeleted,
  performanceCollection,
} from "@/db/performances";
import { addScouter, mergeScouters, scouterCollection } from "@/db/scouters";
import { migrate, type V5Event, type V5Performance } from "@/migrate/v5-to-v6";
import { readV5Database, writeMigration } from "@/migrate/write";
import { startMongo, type TestMongo } from "../support/mongo";

const root = process.cwd();
const read = (...p: string[]) => JSON.parse(readFileSync(join(root, ...p), "utf8"));
const NOW = 1758000000000;

const SEASONS = {
  2025: { dump: "2025Reefscape", config: ["config", "seasons", "2025", "match-scouting.json"] },
  2026: { dump: "2026Rebuilt", config: ["config", "match-scouting.json"] },
} as const;

function v5Export(season: keyof typeof SEASONS) {
  const { dump } = SEASONS[season];
  return {
    performances: read("tools", "oracle", "fixtures", "db", `${dump}.teamMatchPerformances.json`),
    events: read("tools", "oracle", "fixtures", "db", `${dump}.events.json`),
  } as { performances: V5Performance[]; events: V5Event[] };
}

const migrated = (season: keyof typeof SEASONS) =>
  migrate(v5Export(season), {
    config: read(...SEASONS[season].config) as MatchScoutingConfig,
    now: NOW,
  });

let mongo: TestMongo;
let db: Db;

beforeAll(async () => {
  mongo = await startMongo("spot-migrate-test");
  db = mongo.db;
}, 180_000);

afterAll(async () => {
  await mongo?.stop();
});

beforeEach(async () => {
  await db.dropDatabase();
  await ensureCollections(db);
});

const count = (name: string, filter = {}) => db.collection(name).countDocuments(filter);

describe("#416, ST-11: migrating into MongoDB", () => {
  it("a dry run writes nothing, and says what it would write", async () => {
    const result = migrated(2026);
    const report = await writeMigration(db, result, { dryRun: true });
    expect(report).toMatchObject({
      dryRun: true,
      events: { written: 4, present: 0, conflicts: [] },
      scouters: { written: 31, present: 0 },
      performances: { written: 435, present: 0, deleted: 0 },
      accountedFor: true,
    });
    expect(await count(COLLECTIONS["team-match-performance"])).toBe(0);
  });

  it("migrate, migrate again: nothing doubled, and the report's counts right", async () => {
    const result = migrated(2026);
    const first = await writeMigration(db, result);
    expect(first).toMatchObject({
      dryRun: false,
      events: { written: 4, present: 0 },
      scouters: { written: 31, present: 0 },
      performances: { written: 435, present: 0, nonceConflicts: 0 },
      accountedFor: true,
    });
    expect(await count(COLLECTIONS["team-match-performance"])).toBe(435);
    // The duplicates the legacy pipeline collapsed stay, superseded (docs/spec/21 §3).
    expect(await count(COLLECTIONS["team-match-performance"], { superseded: true })).toBe(22);
    expect(await count(COLLECTIONS.event)).toBe(4);
    expect(await count(COLLECTIONS.scouter)).toBe(31);

    const again = await writeMigration(db, result);
    expect(again).toMatchObject({
      events: { written: 0, present: 4 },
      scouters: { written: 0, present: 31 },
      performances: { written: 0, present: 435 },
      accountedFor: true,
    });
    expect(await count(COLLECTIONS["team-match-performance"])).toBe(435);
  });

  it("both seasons go into one database, as at the cutover", async () => {
    await writeMigration(db, migrated(2025));
    const second = await writeMigration(db, migrated(2026));
    expect(second.events.conflicts).toEqual([]);
    expect(await count(COLLECTIONS["team-match-performance"])).toBe(407 + 435);
    expect(await count(COLLECTIONS.event)).toBe(22 + 4);
  });

  it("run again later, it undoes nothing an admin did: a delete, a change, a merge", async () => {
    const result = migrated(2026);
    await writeMigration(db, result);
    const [gone, changed] = result.performances.filter((p) => !p.superseded);
    await moveToDeleted(db, (await getPerformance(db, gone._id))!, NOW);
    await performanceCollection(db).updateOne(
      { _id: changed._id },
      {
        $set: {
          flag: { flagged: true, reason: "Checked against video", source: "human", at: NOW },
        },
      },
    );
    const legacy = result.scouters[0];
    await addScouter(db, { id: "700001", name: legacy.displayName });
    expect((await mergeScouters(db, "700001", legacy._id)).status).toBe("merged");

    const again = await writeMigration(db, result);
    expect(again).toMatchObject({
      performances: { written: 0, present: 434, deleted: 1 },
      scouters: { written: 0, present: 30, merged: [legacy._id] },
      accountedFor: true,
    });
    expect(await getPerformance(db, gone._id)).toBeNull(); // DV-20: not brought back
    expect(await deletedCollection(db).countDocuments({ _id: gone._id })).toBe(1);
    expect((await getPerformance(db, changed._id))!.flag.reason).toBe("Checked against video");
    expect(await scouterCollection(db).countDocuments({ _id: legacy._id })).toBe(0); // SEC-6a
  });

  it("an event v6 has under the same code is left out with its records, and named", async () => {
    const result = migrated(2026);
    const mine = await createEvent(db, { tbaKey: "2026mnwi", label: "official" });
    const report = await writeMigration(db, result);
    const v5Id = result.events.find((e) => e.code === "2026mnwi_official")!._id;
    const itsRecords = result.performances.filter((p) => p.eventId === v5Id).length;
    expect(itsRecords).toBeGreaterThan(0);
    expect(report.events.conflicts).toEqual([{ code: "2026mnwi_official", v5Id, v6Id: mine._id }]);
    expect(report.performances).toMatchObject({
      written: 435 - itsRecords,
      withConflictingEvent: itsRecords,
    });
    expect(report.accountedFor).toBe(true);
    expect(await eventCollection(db).countDocuments({ code: "2026mnwi_official" })).toBe(1);
  });
});

describe("#416: what the migration leaves out is accounted for", () => {
  it("blank records and skipped events count toward every v5 record", async () => {
    const v5 = v5Export(2026);
    const [first, second] = v5.performances;
    v5.performances = [
      { ...first, matchNumber: 0 },
      { ...second, robotNumber: 0 },
      ...v5.performances.slice(2),
    ];
    const test = v5.events.find((e) => e.code === "2025ilch_SPOT_TestData")!;
    const config = read(...SEASONS[2026].config) as MatchScoutingConfig;
    const result = migrate(v5, { config, now: NOW, skipEvents: [test.code] });
    expect(result.report.leftOut.blank).toHaveLength(2);
    const report = await writeMigration(db, result);
    expect(report).toMatchObject({ performances: { written: 433 }, accountedFor: true });
    expect(await count(COLLECTIONS.event)).toBe(3);
  });
});

describe("#416: reading v5's database directly", () => {
  it("reads what mongoexport would write, so the migration is the same", async () => {
    const v5 = mongo.client.db("v5-2026Rebuilt");
    const exported = v5Export(2026);
    // Into the database as v5 stored them: ObjectIds, numbers, from mongoexport's JSON.
    const asStored = (docs: unknown[]) =>
      docs.map((d) => BSON.EJSON.deserialize(d as BSON.Document, { relaxed: false }));
    await v5.collection("teamMatchPerformances").insertMany(asStored(exported.performances));
    await v5.collection("events").insertMany(asStored(exported.events));
    try {
      const config = read(...SEASONS[2026].config) as MatchScoutingConfig;
      const fromDatabase = migrate(await readV5Database(v5), { config, now: NOW });
      const fromFiles = migrate(exported, { config, now: NOW });
      const byId = <T extends { _id: string }>(list: T[]) =>
        [...list].sort((a, b) => a._id.localeCompare(b._id));
      expect(byId(fromDatabase.performances)).toEqual(byId(fromFiles.performances));
      expect(byId(fromDatabase.events)).toEqual(byId(fromFiles.events));
      expect(fromDatabase.report).toEqual(fromFiles.report);
    } finally {
      await v5.dropDatabase();
    }
  });
});

describe("#416: npm run migrate", () => {
  const dump = (name: string) =>
    join("tools", "oracle", "fixtures", "db", `2026Rebuilt.${name}.json`);
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync("npx", ["tsx", "scripts/migrate-data.ts", ...args], {
      encoding: "utf8",
      env: { ...process.env, MONGODB_URI: "", V5_MONGODB_URI: "", ...env },
    });
  const files = [
    "--config",
    "config/match-scouting.json",
    "--performances",
    dump("teamMatchPerformances"),
    "--events",
    dump("events"),
  ];

  it("a dry run, then --write, then again: the second writes nothing", () => {
    const env = { MONGODB_URI: mongo.uri };
    const dry = run(files, env);
    expect(dry.status, dry.stderr).toBe(0);
    expect(dry.stdout).toMatch(/dry run against v6's database .*\/spot-migrate-test/);
    expect(dry.stdout).toContain("records: would write 435, already there 0");
    expect(dry.stdout).toContain("nothing was written: add --write to write it");
    expect(dry.stdout).not.toContain(mongo.uri); // only the host and database, never a password

    const write = run([...files, "--write"], env);
    expect(write.status, write.stderr).toBe(0);
    expect(write.stdout).toContain("records: wrote 435, already there 0");
    expect(write.stdout).toContain("every v5 record is accounted for");

    const again = run([...files, "--write"], env);
    expect(again.stdout).toContain("records: wrote 0, already there 435");
  }, 60_000);

  it("lists what it skips, and refuses an event code v5 does not have", () => {
    const skip = run([...files, "--skip-event", "2025ilch_SPOT_TestData"]);
    expect(skip.status, skip.stderr).toBe(0);
    expect(skip.stdout).toContain("skipped event 2025ilch_SPOT_TestData (0 records)");
    const typo = run([...files, "--skip-event", "2025ilch_SPOT_TestDta"]);
    expect(typo.status).toBe(2);
    expect(typo.stderr).toMatch(/There is no event 2025ilch_SPOT_TestDta in v5's data/);
  }, 60_000);

  it("a database that doesn't answer: what to fix, before any work, and no stack trace", () => {
    const nowhere = "mongodb://spot:s3cret-pass@127.0.0.1:9/spot?serverSelectionTimeoutMS=500";
    const r = run([...files, "--out", "never-written"], { MONGODB_URI: nowhere });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/Could not reach v6's database 127\.0\.0\.1:9\/spot \(MONGODB_URI\)/);
    expect(r.stderr).toMatch(/Nothing answered at MONGODB_URI's address/);
    expect(r.stderr).not.toContain("s3cret-pass");
    expect(r.stderr).not.toMatch(/^\s+at /m);
    expect(r.stdout).not.toContain("performances"); // nothing read or migrated first
  }, 60_000);

  it("#416, ST-10: --season, --event, and records with no event: left out, listed, counted", () => {
    const dir = mkdtempSync(join(tmpdir(), "spot-migrate-"));
    try {
      const v5 = v5Export(2026);
      const [a, b, c, d] = v5.performances;
      delete a.eventNumber;
      delete b.eventNumber;
      c.eventNumber = 2; // v4 stored an integer
      d.timestamp = { $numberLong: String(Date.parse("2025-11-05T18:00:00Z")) }; // a test, in 2025
      const performances = join(dir, "teamMatchPerformances.json");
      writeFileSync(performances, JSON.stringify(v5.performances));
      const args = [
        "--config",
        "config/match-scouting.json",
        "--performances",
        performances,
        "--events",
        dump("events"),
      ];
      const r = run([...args, "--season", "2026", "--event", "2026mnwi_official"], {
        MONGODB_URI: mongo.uri,
      });
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain("left out, no event v5 has (3):");
      expect(r.stdout).toMatch(/eventNumber none: 2 records, matches \d+–\d+, submitted 2026-/);
      expect(r.stdout).toMatch(/eventNumber 2: 1 records/);
      expect(r.stdout).toContain(
        "left out, submitted outside 2026 (1):\n  2026mnwi_official: 1 records",
      );
      for (const code of ["2025ilch_SPOT_TestData", "2026ilch_official", "2026joh_official"])
        expect(r.stdout).toContain(`skipped event ${code} (0 records)`);
      expect(r.stdout).toContain("events: would write 1, already there 0");
      expect(r.stdout).toContain("records: would write 431, already there 0");
      expect(r.stdout).toContain("every v5 record is accounted for");

      expect(run([...args, "--season", "26"]).stderr).toMatch(/--season takes the season's year/);
      expect(run([...args, "--event", "2026mnwi_offical"]).status).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("refuses to write without MONGODB_URI, or into v5's own database", () => {
    const noTarget = run([...files, "--write"]);
    expect(noTarget.status).toBe(2);
    expect(noTarget.stderr).toMatch(/MONGODB_URI/);
    const same = run(["--config", "config/match-scouting.json", "--from-database", "--write"], {
      MONGODB_URI: mongo.uri,
      V5_MONGODB_URI: mongo.uri,
    });
    expect(same.status).toBe(2);
    expect(same.stderr).toMatch(/name the same database/);
  }, 60_000);
});
