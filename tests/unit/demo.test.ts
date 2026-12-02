/**
 * Demo mode (#374; docs/spec/01 DM-MODE-1 to DM-MODE-6, decided 2026-11-29): set from the
 * environment as the server starts; a generated event kept apart and reset by an admin; a lone
 * visitor let in at once, and the next match coming up when they submit; visitors looking at the
 * admin pages but changing nothing; and TBA never asked about the generated event.
 */
import type { Db, MongoClient } from "mongodb";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureCollections } from "@/db/collections";
import { createEvent } from "@/db/events";
import { performanceCollection } from "@/db/performances";
import { effectiveMatches, getSchedule } from "@/db/schedules";
import { addScouter, scouterCollection } from "@/db/scouters";
import { sessionCollection } from "@/db/sessions";
import { getSettings } from "@/db/settings";
import { getTbaData } from "@/db/tba-data";
import { forgetDemoDatabase } from "@/demo/database";
import { nextDemoMatch } from "@/demo/match";
import { readFileSync } from "node:fs";
import {
  DEMO_EVENT_CODE,
  DEMO_MATCHES,
  DEMO_SCOUTED,
  DEMO_TEAMS,
  demoFrom,
  readsTba,
} from "@/demo/mode";
import { resetDemo, seedDemo } from "@/demo/seed";
import { tbaDataFor } from "@/public-data/tba";
import { scheduleView } from "@/schedule/service";
import { Runtime } from "@/sessions/runtime";
import { startMongo, type TestMongo } from "../support/mongo";

const NOW = 1_780_000_000_000;
const DAY = 86_400_000;
const neverFetch = (() => {
  throw new Error("TBA was asked");
}) as unknown as typeof fetch;

let mongo: TestMongo;
let db: Db;

beforeAll(async () => {
  mongo = await startMongo("spot-demo-test");
  db = mongo.db;
}, 180_000);

afterAll(async () => {
  await mongo?.stop();
});

beforeEach(async () => {
  await db.dropDatabase();
  await ensureCollections(db);
  forgetDemoDatabase();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("DM-MODE-3: a property of the deployment, read once as the server starts", () => {
  it("SPOT_DEMO=true turns it on, and nothing else does", () => {
    expect(demoFrom({ SPOT_DEMO: "true" })).toBe(true);
    for (const value of [undefined, "", "false", "1", "yes", "TRUE"])
      expect(demoFrom({ SPOT_DEMO: value })).toBe(false);
  });

  it("changing the environment while SPOT runs changes nothing", async () => {
    vi.stubEnv("SPOT_DEMO", "true");
    vi.resetModules();
    const mode = await import("@/demo/mode");
    expect(mode.isDemo()).toBe(true);
    vi.stubEnv("SPOT_DEMO", "false");
    expect(mode.isDemo()).toBe(true);
    vi.resetModules();
  });
});

describe("DM-MODE-6: on a demo, visitors look at the admin pages, and a change says why it is refused", () => {
  const passed = (r: Response) => r.headers.get("x-middleware-next") === "1";
  const request = (path: string, method = "GET", cookie?: string) =>
    new NextRequest(`http://localhost:3000${path}`, {
      method,
      headers: cookie ? { cookie } : undefined,
    });
  const client = globalThis as typeof globalThis & { __spotMongo?: { client: MongoClient } };

  async function demoProxy() {
    vi.stubEnv("SPOT_DEMO", "true");
    vi.stubEnv("SPOT_ADMIN_PASSWORD", "demo-test-password");
    vi.stubEnv("MONGODB_URI", mongo.uri);
    vi.resetModules();
    const { proxy } = await import("@/proxy");
    const { ADMIN_COOKIE, createAdminSession } = await import("@/auth/admin-session");
    return { proxy, cookie: `${ADMIN_COOKIE}=${await createAdminSession()}` };
  }

  afterEach(async () => {
    await client.__spotMongo?.client.close().catch(() => undefined);
    delete client.__spotMongo;
    vi.resetModules();
  });

  it("on its own database: reads go through, changes get 403 and the reason, the admin may change anything", async () => {
    await seedDemo(db, { now: NOW });
    forgetDemoDatabase(); // as after a restart: proxy checks for itself
    const { proxy, cookie } = await demoProxy();
    for (const path of ["/admin", "/admin/edit", "/admin/settings", "/api/admin/performances"])
      expect(passed(await proxy(request(path))), path).toBe(true);
    for (const [path, method] of [
      ["/api/admin/registry", "POST"],
      ["/api/admin/performances/abc", "DELETE"],
      ["/api/admin/demo", "POST"],
    ]) {
      const r = await proxy(request(path, method));
      expect(r.status, path).toBe(403);
      expect(await r.json()).toMatchObject({
        error: "demo",
        message: expect.stringMatching(/look at every admin page, but not change anything/),
      });
    }
    expect(passed(await proxy(request("/api/admin/demo", "POST", cookie)))).toBe(true);
  });

  it("pointed at a team's real database, it stays shut: students' names are never shown", async () => {
    await createEvent(db, { tbaKey: "2026mnwi", label: "official" });
    await addScouter(db, { id: "700001", name: "Alex Rivera" });
    const { proxy, cookie } = await demoProxy();
    const page = await proxy(request("/admin/edit"));
    expect(page.status).toBe(307); // to sign-in, as on any team's server
    expect((await proxy(request("/api/admin/scouters"))).status).toBe(401);
    expect((await proxy(request("/api/admin/registry", "POST"))).status).toBe(401);
    expect(passed(await proxy(request("/api/admin/scouters", "GET", cookie)))).toBe(true);
  });
});

describe("DM-MODE-4: nothing a demo opens up is open until its database is found to be its own", () => {
  it("the runtime waits for an admin, as at an event, until the check passes", async () => {
    vi.stubEnv("SPOT_DEMO", "true");
    vi.resetModules();
    const { demoActive, ownDatabase } = await import("@/demo/database");
    expect(demoActive()).toBe(false);
    await createEvent(db, { tbaKey: "2026mnwi", label: "official" });
    await expect(ownDatabase(db)).rejects.toMatchObject({ code: "demo-needs-own-database" });
    expect(demoActive()).toBe(false);
    await db.dropDatabase();
    await ensureCollections(db);
    await ownDatabase(db);
    expect(demoActive()).toBe(true);
    vi.resetModules();
  });
});

describe("DM-MODE-4: a generated event, kept apart, and reset by an admin", () => {
  it("#440: seeds a regional's 70 qualifications, the first 51 scouted, the 52nd current, and makes it active", async () => {
    const event = await seedDemo(db, { now: NOW });
    expect(event).toMatchObject({ code: DEMO_EVENT_CODE, joinCode: expect.any(String) });

    const records = await performanceCollection(db).find({ eventId: event._id }).toArray();
    expect(new Set(records.map((r) => r.matchNumber)).size).toBe(DEMO_SCOUTED);
    expect(records.every((r) => r.matchNumber <= DEMO_SCOUTED)).toBe(true);
    expect(records).toHaveLength(DEMO_SCOUTED * 6);

    const schedule = await getSchedule(db, event._id);
    const matches = effectiveMatches(schedule);
    expect(matches).toHaveLength(DEMO_MATCHES);
    expect(matches.every((m) => m.red.every(Boolean) && m.blue.every(Boolean))).toBe(true);
    expect(schedule.currentMatch).toEqual({ level: "qual", number: DEMO_SCOUTED + 1 });
    // The schedule agrees with the records about who played where.
    const m1 = matches.find((m) => m.number === 1)!;
    expect(new Set([...m1.red, ...m1.blue])).toEqual(
      new Set(records.filter((r) => r.matchNumber === 1).map((r) => r.team)),
    );

    const tba = await getTbaData(db, event._id);
    expect(tba?.matches).toHaveLength(DEMO_SCOUTED);
    expect(tba?.teams.length).toBeGreaterThan(6);

    const settings = await getSettings(db);
    expect(settings.activeEventId).toBe(event._id);
    // Visitors add themselves; nobody's pretend name is taken twice.
    expect(await scouterCollection(db).countDocuments()).toBe(0);

    // Seeding again finds it.
    expect((await seedDemo(db, { now: NOW + DAY }))._id).toBe(event._id);
    expect(await performanceCollection(db).countDocuments()).toBe(records.length);
  });

  it("#440: the schedule is the size of 2025ilch's, and made as an event's is", async () => {
    const event = await seedDemo(db, { now: NOW });
    const matches = effectiveMatches(await getSchedule(db, event._id));
    // 38 teams, 11 qualifications each: 70, two teams playing a twelfth to fill the last.
    expect(DEMO_TEAMS).toHaveLength(38);
    expect(DEMO_MATCHES).toBe(70);
    expect(DEMO_SCOUTED).toBe(51);
    const played = new Map<string, number[]>();
    for (const m of matches)
      for (const team of [...m.red, ...m.blue])
        played.set(team!, [...(played.get(team!) ?? []), m.number]);
    const counts = [...played.values()].map((n) => n.length);
    expect(counts.filter((n) => n === 11)).toHaveLength(36);
    expect(counts.filter((n) => n === 12)).toHaveLength(2);
    // A team waits at least four matches between its own, as at 2025ilch.
    const gaps = [...played.values()].flatMap((n) => n.slice(1).map((x, i) => x - n[i]));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(4);
  });

  it("#440: plays the demo's own 2025 files, whatever game is active, with teams no FRC team has", async () => {
    const event = await seedDemo(db, { now: NOW });
    const records = await performanceCollection(db).find({ eventId: event._id }).toArray();

    // Every team is a made-up number, 99001 to 99038, and all 38 play.
    expect(DEMO_TEAMS).toHaveLength(38);
    expect(DEMO_TEAMS.every((t) => Number(t) >= 99001 && Number(t) <= 99038)).toBe(true);
    expect(new Set(records.map((r) => r.team))).toEqual(new Set(DEMO_TEAMS));
    const tba = await getTbaData(db, event._id);
    expect(tba?.teams.every((t) => DEMO_TEAMS.includes(t.team) && t.nickname === null)).toBe(true);

    // The records press 2025's buttons (config/demo), not the active season's (config/).
    const buttons = (folder: string) =>
      new Set<string>(
        JSON.parse(readFileSync(`${folder}/match-scouting.json`, "utf8")).layout.layers.flatMap(
          (l: { buttons: { id: string }[] }) => l.buttons.map((b) => b.id),
        ),
      );
    const demo = buttons("config/demo");
    const active = buttons("config");
    const pressed = new Set(records.flatMap((r) => r.actions.map((a) => a.id)));
    expect([...pressed].filter((id) => !demo.has(id))).toEqual([]);
    expect([...pressed].some((id) => !active.has(id))).toBe(true);

    // TBA's made-up results report 2025's robots (the demo's knownIds), as a real event's would.
    const robot1 = tba?.matches[0]?.score_breakdown?.red?.endGameRobot1;
    expect(["None", "Parked", "ShallowCage", "DeepCage"]).toContain(robot1);
  });

  it("refuses a database that holds any other event", async () => {
    await createEvent(db, { tbaKey: "2026mnwi", label: "official" });
    await expect(seedDemo(db)).rejects.toMatchObject({
      status: 409,
      code: "demo-needs-own-database",
      message: expect.stringContaining("2026mnwi_official"),
    });
    await expect(resetDemo(db)).rejects.toMatchObject({ code: "demo-needs-own-database" });
  });

  it("a reset clears what visitors added and generates it again, with the same event and code", async () => {
    const event = await seedDemo(db, { now: NOW });
    await addScouter(db, { id: "visitor-1", name: "Pat Visitor" });
    const one = await performanceCollection(db).findOne({ eventId: event._id });
    await performanceCollection(db).insertOne({
      ...one!,
      _id: "f".repeat(24),
      matchNumber: DEMO_SCOUTED + 1,
      scouterId: "visitor-1",
      nonce: "visitor-nonce-1",
    });

    const again = await resetDemo(db, { now: NOW + DAY });
    expect(again).toMatchObject({ _id: event._id, joinCode: event.joinCode });
    expect(await scouterCollection(db).countDocuments()).toBe(0);
    expect(await performanceCollection(db).countDocuments({ scouterId: "visitor-1" })).toBe(0);
    expect(await performanceCollection(db).countDocuments()).toBe(DEMO_SCOUTED * 6);
    expect((await getSchedule(db, event._id)).currentMatch?.number).toBe(DEMO_SCOUTED + 1);
  });
});

describe("DM-MODE-2, RT-13: a lone visitor goes in at once, and the next match comes when they submit", () => {
  async function visitor(runtime: Runtime, id: string, joinCode: string | null) {
    const deviceId = `device-${id}-0001`;
    await runtime.signIn(id, deviceId, joinCode, `Visitor ${id}`);
    const abort = new AbortController();
    const stream = await runtime.openStream(id, deviceId, abort.signal);
    return { id, abort, stream };
  }
  const entry = async (runtime: Runtime, id: string) =>
    (await runtime.snapshot())!.entries.find((e) => e.scouterId === id)!;

  it("in, scout, submit, and straight into the next match; after the last, back to the first unscouted", async () => {
    const event = await seedDemo(db, { now: NOW });
    const runtime = new Runtime({ db, demo: true });
    const v = await visitor(runtime, "visitor-1", event.joinCode);
    expect(await entry(runtime, v.id)).toMatchObject({
      matchNumber: DEMO_SCOUTED + 1,
      entered: true,
    });

    await runtime.act(v.id, `device-${v.id}-0001`, "start");
    await runtime.act(v.id, `device-${v.id}-0001`, "finish");
    expect((await runtime.snapshot())!.match).toMatchObject({ number: DEMO_SCOUTED + 2 });
    expect(await entry(runtime, v.id)).toMatchObject({
      matchNumber: DEMO_SCOUTED + 2,
      status: "waiting",
      entered: true,
    });
    v.abort.abort();
    await runtime.flush();

    const matches = effectiveMatches(await getSchedule(db, event._id));
    expect(nextDemoMatch(matches, { level: "qual", number: DEMO_SCOUTED + 5 })).toEqual({
      level: "qual",
      number: DEMO_SCOUTED + 6,
    });
    expect(nextDemoMatch(matches, { level: "qual", number: DEMO_MATCHES })).toEqual({
      level: "qual",
      number: DEMO_SCOUTED + 1,
    });
  });

  it("a visitor who closed the page holds no one up; away from a demo, the match stays", async () => {
    const event = await seedDemo(db, { now: NOW });
    const runtime = new Runtime({ db, demo: true });
    const gone = await visitor(runtime, "visitor-2", event.joinCode);
    await runtime.act(gone.id, `device-${gone.id}-0001`, "start");
    gone.abort.abort(); // closed the page while scouting
    const v = await visitor(runtime, "visitor-3", event.joinCode);
    expect(await entry(runtime, v.id)).toMatchObject({
      matchNumber: DEMO_SCOUTED + 1,
      entered: true,
    });
    await runtime.act(v.id, `device-${v.id}-0001`, "start");
    await runtime.act(v.id, `device-${v.id}-0001`, "finish");
    expect((await runtime.snapshot())!.match).toMatchObject({ number: DEMO_SCOUTED + 2 });
    v.abort.abort();
    await runtime.flush();

    // The same on a real event's server: the admin chooses the next match.
    const real = new Runtime({ db, demo: false });
    const w = await visitor(real, "visitor-4", event.joinCode);
    const at = (await entry(real, w.id)).matchNumber!;
    await real.act(w.id, `device-${w.id}-0001`, "start");
    await real.act(w.id, `device-${w.id}-0001`, "finish");
    expect((await real.snapshot())!.match).toMatchObject({ number: at });
    w.abort.abort();
    await real.flush();
  });

  it("a restart signs every device out, and the reset leaves no session behind (AD-27)", async () => {
    const event = await seedDemo(db, { now: NOW });
    const runtime = new Runtime({ db, demo: true });
    const v = await visitor(runtime, "visitor-5", event.joinCode);
    await runtime.flush();
    expect(await sessionCollection(db).countDocuments({ eventId: event._id })).toBe(1);

    const text = new Response(v.stream.body).text();
    await runtime.restart(() => resetDemo(db, { now: NOW + DAY }));
    await runtime.flush();
    v.abort.abort();
    expect(await text).toContain("signed-out");
    expect(await sessionCollection(db).countDocuments({ eventId: event._id })).toBe(0);
    expect((await runtime.snapshot())!).toMatchObject({ entries: [] });
  });
});

describe("#374: TBA is never asked about the demo's generated event", () => {
  it("its results and schedule are the generated ones, however old", async () => {
    const event = await seedDemo(db, { now: NOW });
    expect(readsTba(event)).toBe(false);
    expect(readsTba({ tbaKey: "2026mnwi" })).toBe(true);

    const results = await tbaDataFor(db, event, { now: NOW + DAY, fetchImpl: neverFetch });
    expect(results).toMatchObject({ error: null });
    expect(results.data?.matches).toHaveLength(DEMO_SCOUTED);

    const schedule = await scheduleView(db, event._id, {
      now: NOW + DAY,
      fetchImpl: neverFetch,
      refresh: true,
    });
    expect(schedule).toMatchObject({ tbaError: null });
    expect(schedule.matches).toHaveLength(DEMO_MATCHES);
  });
});
