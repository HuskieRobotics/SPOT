/**
 * Removing the positions a scouter's device recorded wrongly (AD-26, F-31, #434), on the
 * in-memory MongoDB with the oracle's real 2026 export migrated in: a dry run changes nothing,
 * a write removes only that scouter's positions at that event and keeps every action, and a
 * second run finds nothing more.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MatchScoutingConfig } from "@/config/types";
import type { Action, TeamMatchPerformance } from "@/data/types";
import { ensureCollections } from "@/db/collections";
import { performanceCollection } from "@/db/performances";
import { addScouter, mergeScouters } from "@/db/scouters";
import { clearPositions, withoutPosition } from "@/edit/positions";
import { migrate, type V5Event, type V5Performance } from "@/migrate/v5-to-v6";
import { writeMigration } from "@/migrate/write";
import { startMongo, type TestMongo } from "../support/mongo";

const root = process.cwd();
const read = (...p: string[]) => JSON.parse(readFileSync(join(root, ...p), "utf8"));
const EVENT = "2026mnwi_official";

const migrated = migrate(
  {
    performances: read(
      "tools",
      "oracle",
      "fixtures",
      "db",
      "2026Rebuilt.teamMatchPerformances.json",
    ) as V5Performance[],
    events: read("tools", "oracle", "fixtures", "db", "2026Rebuilt.events.json") as V5Event[],
  },
  { config: read("config", "match-scouting.json") as MatchScoutingConfig, now: 1758000000000 },
);

const positionsIn = (records: TeamMatchPerformance[]) =>
  records.flatMap((r) => r.actions).filter((a) => a.other?.pos !== undefined).length;

// The scouter with the most positions in the export.
const byScouter = Map.groupBy(
  migrated.performances.filter((p) => p.scouterId),
  (p) => p.scouterId!,
);
const [scouterId, theirs] = [...byScouter].sort((a, b) => positionsIn(b[1]) - positionsIn(a[1]))[0];

let mongo: TestMongo;
let db: Db;

beforeAll(async () => {
  mongo = await startMongo("spot-positions-test");
  db = mongo.db;
}, 180_000);

afterAll(async () => {
  await mongo?.stop();
});

beforeEach(async () => {
  await db.dropDatabase();
  await ensureCollections(db);
  await writeMigration(db, migrated);
});

const all = () => performanceCollection(db).find({}).toArray();

describe("AD-26, F-31, #434: removing one scouter's positions at an event", () => {
  it("withoutPosition keeps the action, and whatever else `other` held", () => {
    const action = { id: "StartShooting", ts: 1000, phase: "teleop" } as Action;
    expect(withoutPosition({ ...action, other: { pos: { x: 1, y: 2 } } })).toEqual(action);
    expect(withoutPosition({ ...action, other: { pos: { x: 1, y: 2 }, note: "a" } })).toEqual({
      ...action,
      other: { note: "a" },
    });
    expect(withoutPosition(action)).toBe(action);
  });

  it("a dry run changes nothing; a write removes only theirs; again, nothing more", async () => {
    const expected = positionsIn(theirs);
    expect(expected).toBeGreaterThan(0);
    const before = await all();

    const dry = await clearPositions(db, { eventCode: EVENT, scouterId });
    expect(dry).toMatchObject({ ok: true, report: { dryRun: true, positions: expected } });
    expect(await all()).toEqual(before);

    const write = await clearPositions(db, { eventCode: EVENT, scouterId }, { dryRun: false });
    expect(write).toMatchObject({ ok: true, report: { positions: expected } });
    const after = await all();
    const mine = (records: TeamMatchPerformance[]) =>
      records.filter((r) => r.scouterId === scouterId);
    const others = (records: TeamMatchPerformance[]) =>
      records.filter((r) => r.scouterId !== scouterId);
    expect(positionsIn(mine(after))).toBe(0);
    expect(others(after)).toEqual(others(before)); // nobody else's record changes
    // Every action stays, in order, with all but its position.
    for (const record of mine(after)) {
      const was = before.find((r) => r._id === record._id)!;
      expect(record.actions).toEqual(was.actions.map(withoutPosition));
      expect({ ...record, actions: [] }).toEqual({ ...was, actions: [] });
    }

    const again = await clearPositions(db, { eventCode: EVENT, scouterId }, { dryRun: false });
    expect(again).toMatchObject({ ok: true, report: { positions: 0, records: [] } });
  });

  it("finds a scouter merged into a student ID by either id (SEC-6a)", async () => {
    await addScouter(db, { id: "700001", name: "Merged Scouter" });
    expect((await mergeScouters(db, "700001", scouterId)).status).toBe("merged");
    const byStudentId = await clearPositions(db, { eventCode: EVENT, scouterId: "700001" });
    expect(byStudentId).toMatchObject({
      ok: true,
      report: { scouterIds: ["700001", scouterId], positions: positionsIn(theirs) },
    });
    const byOldId = await clearPositions(db, { eventCode: EVENT, scouterId });
    expect(byOldId).toMatchObject({ ok: true, report: { positions: positionsIn(theirs) } });
  });

  it("names an event or scouter it can't find, and changes nothing", async () => {
    const before = await all();
    expect(await clearPositions(db, { eventCode: "2026mnwi_offical", scouterId })).toMatchObject({
      ok: false,
      reason: "no-event",
    });
    expect(
      await clearPositions(db, { eventCode: EVENT, scouterId: "nobody" }, { dryRun: false }),
    ).toMatchObject({ ok: false, reason: "no-scouter" });
    expect(await all()).toEqual(before);
  });
});

describe("AD-26: npm run positions:clear", () => {
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync("npx", ["tsx", "scripts/clear-positions.ts", ...args], {
      encoding: "utf8",
      env: { ...process.env, MONGODB_URI: "", ...env },
    });
  const args = ["--event", EVENT, "--scouter", scouterId];

  it("a dry run, then --write, then again: it prints matches and teams, never the name", () => {
    const env = { MONGODB_URI: mongo.uri };
    const n = positionsIn(theirs);
    const dry = run(args, env);
    expect(dry.status, dry.stderr).toBe(0);
    expect(dry.stdout).toMatch(/dry run against v6's database .*\/spot-positions-test/);
    expect(dry.stdout).toMatch(/  match \d+ team \d+: \d+ positions/);
    expect(dry.stdout).toContain(`would remove ${n} positions`);
    expect(dry.stdout).toContain("nothing was changed: add --write to remove them");
    expect(dry.stdout).not.toContain(scouterId);

    const write = run([...args, "--write"], env);
    expect(write.status, write.stderr).toBe(0);
    expect(write.stdout).toContain(`${EVENT}: removed ${n} positions`);

    const again = run([...args, "--write"], env);
    expect(again.stdout).toContain(`${EVENT}: removed 0 positions from 0 records`);
  }, 60_000);

  it("refuses without MONGODB_URI, an event, or a scouter", () => {
    expect(run(args).stderr).toMatch(/MONGODB_URI/);
    expect(run(["--event", EVENT]).status).toBe(2);
    const unknown = run(["--event", EVENT, "--scouter", "nobody"], { MONGODB_URI: mongo.uri });
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toMatch(/There is no scouter nobody/);
  }, 60_000);
});
