/**
 * Backups (#449, ST-15; `src/backup/backup.ts`): a backup restored into an empty database gives
 * back every document exactly, a restore refuses a database that holds anything, and the
 * settings page's download is the admin's alone, on a demo too (SEC-8).
 */
import { BSON, type Db } from "mongodb";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  backupFileName,
  backupsToRemove,
  backupTime,
  contents,
  decodeBackup,
  encodeBackup,
  readBackup,
  restoreBackup,
} from "@/backup/backup";
import { ensureCollections, INDEXES } from "@/db/collections";
import { moveToDeleted, performanceCollection } from "@/db/performances";
import { COLLECTIONS, DOCUMENT_KINDS } from "@/data/validate";
import { forgetDemoDatabase } from "@/demo/database";
import { seedDemo } from "@/demo/seed";
import { Runtime } from "@/sessions/runtime";
import { startMongo, type TestMongo } from "../support/mongo";

const NOW = 1_780_000_000_000;
let mongo: TestMongo;
let source: Db;
let target: Db;

beforeAll(async () => {
  mongo = await startMongo("spot-backup-source");
  source = mongo.db;
  target = mongo.client.db("spot-backup-restored");
}, 180_000);

afterAll(async () => {
  await mongo?.stop();
});

beforeEach(async () => {
  await source.dropDatabase();
  await target.dropDatabase();
  await ensureCollections(source);
  forgetDemoDatabase();
});

/** A database with a document in every collection SPOT keeps, written by SPOT itself. */
async function filled(): Promise<void> {
  const event = await seedDemo(source, { now: NOW });
  const runtime = new Runtime({ db: source, demo: true });
  await runtime.signIn("visitor-1", "device-visitor-1-0001", event.joinCode, "Visitor One");
  const abort = new AbortController();
  await runtime.openStream("visitor-1", "device-visitor-1-0001", abort.signal);
  abort.abort();
  await runtime.flush();
  const record = (await performanceCollection(source).findOne({}))!;
  await moveToDeleted(source, record, NOW + 1000);
}

/** Every document of every collection, as canonical Extended JSON: types and all. */
async function everything(db: Db): Promise<Record<string, string[]>> {
  const all: Record<string, string[]> = {};
  for (const kind of DOCUMENT_KINDS) {
    const name = COLLECTIONS[kind];
    all[name] = (await db.collection(name).find({}).sort({ _id: 1 }).toArray()).map((d) =>
      BSON.EJSON.stringify(d, { relaxed: false }),
    );
  }
  return all;
}

describe("ST-15: a backup, and a restore into an empty database", () => {
  it("gives back every document exactly, types included, with SPOT's indexes", async () => {
    await filled();
    const before = await everything(source);
    for (const [name, documents] of Object.entries(before))
      expect(documents.length, `${name} has documents to back up`).toBeGreaterThan(0);

    const backup = await readBackup(source, { now: new Date(NOW), spot: "6.0.0-test" });
    expect(backup).toMatchObject({
      format: "spot-backup",
      version: 1,
      createdAt: new Date(NOW).toISOString(),
      spot: "6.0.0-test",
      database: "spot-backup-source",
    });
    expect(backup.counts).toEqual(
      Object.fromEntries(Object.entries(before).map(([name, d]) => [name, d.length])),
    );

    // Through the file and back, as the scripts and the download do.
    const result = await restoreBackup(target, decodeBackup(encodeBackup(backup)), {
      dryRun: false,
    });
    expect(result).toMatchObject({ ok: true, written: true, counts: backup.counts });
    expect(await everything(target)).toEqual(before);
    const indexes = (name: string) =>
      target
        .collection(name)
        .indexes()
        .then((all) => all.map((i) => i.name));
    for (const kind of DOCUMENT_KINDS)
      for (const index of INDEXES[kind])
        expect(await indexes(COLLECTIONS[kind])).toContain(index.name);
  });

  it("refuses a database that holds anything, and says what it found", async () => {
    await filled();
    const backup = await readBackup(source, { spot: "6.0.0-test" });
    await target.collection("events").insertOne({ _id: "x" } as never);
    await target.collection("notSpots").insertOne({ a: 1 });
    const result = await restoreBackup(target, backup, { dryRun: false });
    expect(result).toMatchObject({
      ok: false,
      reason: "not-empty",
      found: { events: 1, notSpots: 1 },
      message: expect.stringMatching(/not empty: it holds .*1 in events.*name a new one/),
    });
    expect(await contents(target)).toEqual({ events: 1, notSpots: 1 });
  });

  it("an empty database with SPOT's collections in place is empty enough", async () => {
    await filled();
    await ensureCollections(target);
    const backup = await readBackup(source, { spot: "6.0.0-test" });
    expect(await restoreBackup(target, backup, { dryRun: false })).toMatchObject({ ok: true });
  });

  it("a dry run checks everything and writes nothing", async () => {
    await filled();
    const backup = await readBackup(source, { spot: "6.0.0-test" });
    expect(await restoreBackup(target, backup, { dryRun: true })).toMatchObject({
      ok: true,
      written: false,
      counts: backup.counts,
    });
    expect(await contents(target)).toEqual({});
  });

  it("a document this SPOT's data model refuses stops the restore before anything is written", async () => {
    await filled();
    const backup = await readBackup(source, { spot: "6.0.0-test" });
    backup.collections.events[0] = { ...backup.collections.events[0], code: 42 };
    const result = await restoreBackup(target, backup, { dryRun: false });
    expect(result).toMatchObject({
      ok: false,
      reason: "invalid",
      invalid: [{ collection: "events", id: String(backup.collections.events[0]._id) }],
    });
    expect(await contents(target)).toEqual({});
  });
});

describe("ST-15: the backup file", () => {
  it("is gzipped Extended JSON, and an unzipped copy reads the same", async () => {
    await filled();
    const backup = await readBackup(source, { spot: "6.0.0-test" });
    const bytes = encodeBackup(backup);
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    const plain = Buffer.from(BSON.EJSON.stringify(backup, { relaxed: true }));
    expect(decodeBackup(plain)).toEqual(decodeBackup(bytes));
  });

  it("refuses what isn't a SPOT backup, or a newer one", () => {
    expect(() => decodeBackup(Buffer.from("hello"))).toThrow("not a SPOT backup");
    expect(() => decodeBackup(Buffer.from('{"collections": {}}'))).toThrow('"format"');
    const newer = { format: "spot-backup", version: 2, collections: {} };
    expect(() => decodeBackup(Buffer.from(JSON.stringify(newer)))).toThrow("version 2");
    const odd = { format: "spot-backup", version: 1, collections: { elsewhere: [] } };
    expect(() => decodeBackup(Buffer.from(JSON.stringify(odd)))).toThrow("elsewhere");
  });

  it("is named by when it was taken, in a way Windows allows", () => {
    const at = new Date("2026-12-02T01:15:00Z");
    expect(backupFileName(at)).toBe("spot-backup-2026-12-02T01-15-00Z.json.gz");
    expect(backupTime(backupFileName(at))).toEqual(at);
    expect(backupTime("notes.txt")).toBeNull();
  });
});

describe("ST-15: the timer's backups (decided 2026-12-01)", () => {
  it("keeps every one from the last day, and the newest of each of the last 30 days", () => {
    const now = new Date("2026-12-31T12:07:00Z");
    // A backup every 15 minutes for 40 days, and a file that isn't one.
    const names = ["README.txt"];
    for (let t = now.getTime() - 40 * 86_400_000; t <= now.getTime(); t += 15 * 60_000)
      names.push(backupFileName(new Date(t)));
    const removed = new Set(backupsToRemove(names, now));
    const kept = names.filter((n) => !removed.has(n));

    expect(kept).toContain("README.txt");
    const times = kept.map(backupTime).filter((t): t is Date => t !== null);
    const lastDay = times.filter((t) => now.getTime() - t.getTime() <= 86_400_000);
    expect(lastDay).toHaveLength(96 + 1);
    const days = new Set(times.map((t) => t.toISOString().slice(0, 10)));
    expect(days.size).toBe(30);
    // Older than a day, only one a day: the day's newest.
    const older = times.filter((t) => now.getTime() - t.getTime() > 86_400_000);
    for (const t of older)
      expect(t.toISOString().slice(11, 16), t.toISOString()).toMatch(/23:5\d|^12:0\d/);
    expect(backupsToRemove(kept, now)).toEqual([]);
  });
});

describe("ST-15, SEC-8: the download is the admin's alone", () => {
  const request = (cookie?: string) =>
    new NextRequest("http://localhost:3000/api/admin/backup", {
      headers: cookie ? { cookie } : undefined,
    });
  const client = globalThis as typeof globalThis & { __spotMongo?: { client: unknown } };

  async function load(demo: boolean) {
    vi.stubEnv("SPOT_DEMO", demo ? "true" : "false");
    vi.stubEnv("SPOT_ADMIN_PASSWORD", "backup-test-password");
    vi.stubEnv("MONGODB_URI", mongo.uri);
    vi.resetModules();
    const { proxy } = await import("@/proxy");
    const route = await import("@/app/api/admin/backup/route");
    const { ADMIN_COOKIE, createAdminSession } = await import("@/auth/admin-session");
    return { proxy, route, cookie: `${ADMIN_COOKIE}=${await createAdminSession()}` };
  }

  afterEach(async () => {
    const held = client.__spotMongo as { client: { close(): Promise<void> } } | undefined;
    await held?.client.close().catch(() => undefined);
    delete client.__spotMongo;
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("on a team's server: refused without the admin password, a file with it", async () => {
    await filled();
    const { proxy, route, cookie } = await load(false);
    expect((await proxy(request())).status).toBe(401);
    expect((await route.GET(request())).status).toBe(401);

    const response = await route.GET(request(cookie));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/gzip");
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="spot-backup-.+Z\.json\.gz"$/,
    );
    const backup = decodeBackup(Buffer.from(await response.arrayBuffer()));
    expect(backup.counts.scouters).toBeGreaterThan(0);
  });

  it("on a demo, where visitors may read the other admin routes: refused, saying why", async () => {
    await filled();
    forgetDemoDatabase(); // as after a restart: the proxy checks the database for itself
    const { proxy, route, cookie } = await load(true);
    const passed = (r: Response) => r.headers.get("x-middleware-next") === "1";
    expect(passed(await proxy(new NextRequest("http://localhost:3000/api/admin/scouters")))).toBe(
      true,
    );
    const refused = await proxy(request());
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      error: "demo-admin-only",
      message: expect.stringMatching(/every name visitors entered/),
    });
    expect((await route.GET(request())).status).toBe(401);
    expect(passed(await proxy(request(cookie)))).toBe(true);
  });
});
