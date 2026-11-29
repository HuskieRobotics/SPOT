/**
 * The edit page (#410, #414; document 07 AD-10 to AD-16, AD-13a, RT-35, SEC-5, SEC-6a, DV-20,
 * DV-21): the rules an admin's edits follow, what the page shows and filters, the robots nobody
 * scouted, correcting a record's match or team, merging scouters, and the routes on a real
 * MongoDB (T-5).
 * The browser test is `tests/e2e/edit-page.spec.ts`; `admin-auth.test.ts` checks that proxy guards
 * the page and its routes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "mongodb";
import { GET as listRoute } from "@/app/api/admin/performances/route";
import { POST as scoutersRoute } from "@/app/api/admin/scouters/route";
import {
  DELETE as deleteRoute,
  GET as recordRoute,
  POST as editRoute,
} from "@/app/api/admin/performances/[id]/route";
import { POST as submitRoute } from "@/app/api/scouter/performances/route";
import { JOIN_CODE_HEADER } from "@/auth/join-code";
import { createEvent } from "@/db/events";
import { deletedCollection, performanceCollection } from "@/db/performances";
import { updateSchedule } from "@/db/schedules";
import { addScouter, findScouter, rosterFor, scouterCollection } from "@/db/scouters";
import { validatorFor } from "@/db/collections";
import { updateSettings } from "@/db/settings";
import { NOT_FLAGGED, type Assignment, type Flag, type SpotEvent } from "@/data/types";
import {
  actionCounts,
  editRows,
  filterRows,
  filterUnscouted,
  matchChoices,
  NO_FILTERS,
  unscoutedRows,
  type EditRow,
  type UnscoutedRow,
} from "@/edit/records";
import type { PerformanceSummary } from "@/db/performances";
import { getRuntime, resetRuntime } from "@/sessions/runtime";
import {
  afterDelete,
  promote,
  REPLACEMENT_MID_MATCH,
  resolve,
  type RobotRecord,
} from "@/submissions/rules";
import type { Submission } from "@/submissions/submission";
import { startMongo, type TestMongo } from "../support/mongo";

// --------------------------------------------------------------------- the rules

const record = (id: string, submittedAt: number, over: Partial<RobotRecord> = {}): RobotRecord => ({
  _id: id,
  nonce: id,
  scouterId: id.toUpperCase(),
  submittedAt,
  superseded: false,
  coverage: "full",
  flag: NOT_FLAGGED,
  ...over,
});

describe("AD-15, RT-35: an admin's edits and the records that count", () => {
  it("AD-15: deleting the record that counted lets the rules pick from those left", () => {
    const left = [record("a", 100, { superseded: true }), record("b", 200, { superseded: true })];
    expect(afterDelete(left, null)).toEqual(new Map([["b", { superseded: false }]]));
    // Deleting a superseded record changes nothing: another still counts.
    expect(afterDelete([record("a", 100, { superseded: true }), record("b", 200)], null)).toEqual(
      new Map(),
    );
    expect(afterDelete([], null)).toEqual(new Map());
  });

  it("AD-15: the pick follows RT-35, so a released scouter's record still loses", () => {
    const released: Assignment = {
      _id: "e:qual:12:3061",
      tenantId: "default",
      eventId: "e".repeat(24),
      level: "qual",
      matchNumber: 12,
      team: "3061",
      holders: [
        { scouterId: "A", from: 0, until: 10, ended: "released", afterStart: false },
        { scouterId: "B", from: 10, until: null, ended: null, afterStart: false },
      ],
    };
    const left = [
      record("a", 900, { superseded: true }), // the released scouter's, sent last
      record("b", 100, { superseded: true }),
    ];
    expect(afterDelete(left, released)).toEqual(new Map([["b", { superseded: false }]]));
  });

  it("RT-35: promoting a record makes it count, and supersedes the one that did", () => {
    const all = [record("a", 100, { superseded: true }), record("b", 200), record("c", 50)];
    expect(promote(all, "a")).toEqual(
      new Map([
        ["a", { superseded: false }],
        ["b", { superseded: true }],
        ["c", { superseded: true }],
      ]),
    );
    expect(promote([record("b", 200)], "b")).toEqual(new Map()); // already counts
  });

  it("AD-13a, RT-36: a flag an admin cleared is never set again by a rule", () => {
    const midMatch: Assignment = {
      _id: "e:qual:12:3061",
      tenantId: "default",
      eventId: "e".repeat(24),
      level: "qual",
      matchNumber: 12,
      team: "3061",
      holders: [
        { scouterId: "A", from: 0, until: 10, ended: "released", afterStart: false },
        { scouterId: "B", from: 10, until: null, ended: null, afterStart: true },
      ],
    };
    const b = record("b", 100);
    expect(resolve([b], midMatch, 5).get("b")?.flag?.reason).toBe(REPLACEMENT_MID_MATCH);
    const cleared: Flag = { flagged: false, reason: null, source: "human", at: 1 };
    expect(resolve([{ ...b, flag: cleared }], midMatch, 5).get("b")).toBeUndefined();
  });
});

// --------------------------------------------------------------------- the page

const summary = (over: Partial<PerformanceSummary>): PerformanceSummary => ({
  _id: "0".repeat(24),
  tenantId: "default",
  eventId: "e".repeat(24),
  level: "qual",
  matchNumber: 1,
  team: "3061",
  scouterId: "700001",
  source: "app",
  clientVersion: "6.0.0",
  submittedAt: 1,
  matchKey: "q1-3061-n00000000001",
  nonce: "n00000000001",
  coverage: "full",
  superseded: false,
  flag: NOT_FLAGGED,
  notes: null,
  tags: [],
  actionCount: 3,
  ...over,
});

describe("AD-11 to AD-13: what the edit page shows", () => {
  const names = new Map([
    ["700001", "Alex Rivera"],
    ["700002", "Jordan Lee"],
  ]);
  const matches = [
    {
      level: "qual" as const,
      number: 12,
      key: "2026mnwi_qm12",
      red: ["3061", "2338B", "111"] as [string, string, string],
      blue: ["254", "1678", "118"] as [string, string, string],
    },
    {
      level: "playoff" as const,
      number: 14,
      key: "2026mnwi_f1m1",
      red: ["3061", "254", "1678"] as [string, string, string],
      blue: ["111", "118", "2338B"] as [string, string, string],
    },
  ];
  const rows = editRows(
    [
      summary({ _id: "a".repeat(24), matchNumber: 12, team: "3061", submittedAt: 100 }),
      summary({
        _id: "b".repeat(24),
        matchNumber: 12,
        team: "254",
        scouterId: "700002",
        submittedAt: 300,
      }),
      summary({
        _id: "c".repeat(24),
        level: "playoff",
        matchNumber: 14,
        team: "2338B",
        scouterId: "v5name",
        submittedAt: 200,
      }),
      summary({ _id: "d".repeat(24), matchNumber: 40, scouterId: null, submittedAt: 50 }),
    ],
    names,
    matches,
  );
  const ids = (list: EditRow[]) => list.map((r) => r.id[0]);

  it("AD-11: newest first; AD-12: the match by its name, the alliance, the scouter by name", () => {
    expect(ids(rows)).toEqual(["b", "c", "a", "d"]);
    expect(rows.map((r) => [r.match, r.alliance, r.scouterName])).toEqual([
      ["Qual 12", "blue", "Jordan Lee"],
      ["Final 1", "blue", null], // a migrated v5 id is not on the roster: the page shows the id
      ["Qual 12", "red", "Alex Rivera"],
      ["Qual 40", null, null], // not on the schedule, no scouter
    ]);
  });

  it("AD-11: filters by part of a scouter's name or ID, a match number, and a team as typed", () => {
    expect(filterRows(rows, NO_FILTERS)).toHaveLength(4);
    expect(ids(filterRows(rows, { ...NO_FILTERS, scouter: "riv" }))).toEqual(["a"]);
    expect(ids(filterRows(rows, { ...NO_FILTERS, scouter: "V5N" }))).toEqual(["c"]);
    expect(ids(filterRows(rows, { ...NO_FILTERS, match: "12" }))).toEqual(["b", "a"]);
    expect(ids(filterRows(rows, { ...NO_FILTERS, match: "014" }))).toEqual(["c"]);
    expect(ids(filterRows(rows, { ...NO_FILTERS, team: "frc2338b" }))).toEqual(["c"]);
    expect(ids(filterRows(rows, { ...NO_FILTERS, team: "3061", match: "40" }))).toEqual(["d"]);
    expect(filterRows(rows, { ...NO_FILTERS, team: "not a team" })).toEqual([]);
  });

  it("AD-13: counts each action, in the order first pressed", () => {
    const pressed = ["startGame", "score", "miss", "score", "score"].map((id) => ({ id }));
    expect(actionCounts(pressed)).toEqual([
      ["startGame", 1],
      ["score", 3],
      ["miss", 1],
    ]);
    expect(actionCounts([])).toEqual([]);
  });
});

// --------------------------------------------------------------------- the routes

let mongo: TestMongo;
let db: Db;
let event: SpotEvent;
let other: SpotEvent;
const saved = { ...process.env };

beforeAll(async () => {
  mongo = await startMongo("spot-edit-test");
  db = mongo.db;
  process.env.MONGODB_URI = mongo.uri;
  const { getDb } = await import("@/db/client");
  await getDb(); // creates the collections and their indexes
  event = await createEvent(db, { tbaKey: "2026mnwi", label: "official" });
  other = await createEvent(db, { tbaKey: "2026wila", label: "official" });
  await updateSettings(db, { activeEventId: event._id });
  await addScouter(db, { id: "700001", name: "Alex Rivera" });
  await updateSchedule(db, event._id, {
    manual: [
      {
        level: "qual",
        number: 12,
        key: "manual_q12",
        red: ["3061", "1", "2"],
        blue: ["3", "4", "5"],
      },
      {
        level: "qual",
        number: 13,
        key: "manual_q13",
        red: ["254", "1678", "118"],
        blue: ["6", "7", null],
      },
    ],
  });
  resetRuntime();
}, 180_000);

afterAll(async () => {
  resetRuntime();
  await mongo?.stop();
  process.env = saved;
});

beforeEach(async () => {
  await performanceCollection(db).deleteMany({});
  await deletedCollection(db).deleteMany({});
});

let n = 0;
const submission = (over: Partial<Submission> = {}): Submission => ({
  level: "qual",
  matchNumber: 12,
  team: "3061",
  scouterId: "700001",
  nonce: `e${String(++n).padStart(11, "0")}`,
  submittedAt: 1_000,
  clientVersion: "6.0.0",
  coverage: "full",
  actions: ["startGame", "score", "score"].map((id, i) => ({
    id,
    ts: 150_000 - i,
    phase: "auto",
    segment: null,
    segmentKind: null,
    segmentIndex: null,
  })),
  ...over,
});

async function submit(...records: Submission[]) {
  const r = await submitRoute(
    new Request("http://localhost/api/scouter/performances", {
      method: "POST",
      headers: { "content-type": "application/json", [JOIN_CODE_HEADER]: event.joinCode! },
      body: JSON.stringify({ eventId: event._id, records }),
    }),
  );
  return ((await r.json()) as { results: { status: string }[] }).results.map((x) => x.status);
}

async function list(query = "") {
  const r = await listRoute(new Request(`http://localhost/api/admin/performances${query}`));
  return { status: r.status, json: (await r.json()) as { rows: EditRow[]; message?: string } };
}

const context = (id: string) => ({ params: Promise.resolve({ id }) });
const url = (id: string) => `http://localhost/api/admin/performances/${id}`;

async function edit(id: string, body: unknown) {
  const r = await editRoute(
    new Request(url(id), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    context(id),
  );
  return { status: r.status, json: (await r.json()) as Record<string, unknown> };
}

async function remove(id: string) {
  const r = await deleteRoute(new Request(url(id), { method: "DELETE" }), context(id));
  return { status: r.status, json: (await r.json()) as Record<string, unknown> };
}

const byNonce = (nonce: string) => performanceCollection(db).findOne({ nonce });

describe("T-5, AD-10 to AD-13: the edit page's routes", () => {
  it("AD-10, AD-12: lists the active event's records with names and alliances, newest first", async () => {
    const early = submission({ submittedAt: 100 });
    const late = submission({ submittedAt: 200, scouterId: "999999" });
    await submit(early, late);
    const { status, json } = await list();
    expect(status).toBe(200);
    expect(
      json.rows.map((r) => [r.match, r.team, r.alliance, r.scouterName, r.superseded]),
    ).toEqual([
      ["Qual 12", "3061", "red", null, false], // 999999 is not on the roster
      ["Qual 12", "3061", "red", "Alex Rivera", true], // replaced by the re-scout (RT-14a)
    ]);
    expect(json.rows[0]).toMatchObject({ actionCount: 3, scouterId: "999999" });
    expect(json.rows[0]).not.toHaveProperty("actions");
  });

  it("AD-10: any event by its id; refuses an id that is not one, or an event it lacks", async () => {
    await submit(submission());
    expect((await list(`?event=${other._id}`)).json.rows).toEqual([]);
    expect((await list("?event=nope")).status).toBe(400);
    expect((await list(`?event=${"f".repeat(24)}`)).status).toBe(404);
  });

  it("AD-13: a record's actions, in order", async () => {
    const s = submission();
    await submit(s);
    const id = (await byNonce(s.nonce))!._id;
    const r = await recordRoute(new Request(url(id)), context(id));
    const { actions } = (await r.json()) as { actions: { id: string }[] };
    expect(actions.map((a) => a.id)).toEqual(["startGame", "score", "score"]);
    expect(
      (await recordRoute(new Request(url("f".repeat(24))), context("f".repeat(24)))).status,
    ).toBe(404);
  });
});

describe("T-5, AD-13a, AD-14: flagging a record for review", () => {
  it("AD-14: flags with a reason, and clears it; a cleared flag remembers an admin cleared it", async () => {
    const s = submission();
    await submit(s);
    const id = (await byNonce(s.nonce))!._id;
    expect(
      (await edit(id, { action: "flag", reason: "  Robot   number looks wrong " })).json,
    ).toEqual({ ok: true });
    expect((await byNonce(s.nonce))!.flag).toMatchObject({
      flagged: true,
      reason: "Robot number looks wrong",
      source: "human",
    });
    expect((await list()).json.rows[0].flag.reason).toBe("Robot number looks wrong");
    await edit(id, { action: "unflag" });
    expect((await byNonce(s.nonce))!.flag).toMatchObject({
      flagged: false,
      reason: null,
      source: "human",
    });
  });

  it("AD-13a: a reason is optional, and a long one is refused with the limit", async () => {
    const s = submission();
    await submit(s);
    const id = (await byNonce(s.nonce))!._id;
    await edit(id, { action: "flag", reason: "" });
    expect((await byNonce(s.nonce))!.flag).toMatchObject({ flagged: true, reason: null });
    const long = await edit(id, { action: "flag", reason: "x".repeat(301) });
    expect(long.status).toBe(400);
    expect(long.json.message).toMatch(/300 characters/);
    expect((await edit(id, { action: "rename" })).status).toBe(400);
    expect((await edit("f".repeat(24), { action: "flag" })).status).toBe(404);
  });
});

describe("T-5, AD-15, RT-35, DV-20: deleting a record, and choosing the one that counts", () => {
  it("AD-15: deleting the record that counted makes the robot's other record count", async () => {
    const first = submission({ submittedAt: 100 });
    const rescout = submission({ submittedAt: 200 });
    await submit(first, rescout);
    expect((await byNonce(first.nonce))!.superseded).toBe(true);
    expect((await remove((await byNonce(rescout.nonce))!._id)).json).toEqual({ ok: true });
    expect(await byNonce(rescout.nonce)).toBeNull();
    expect((await byNonce(first.nonce))!.superseded).toBe(false);
    expect((await list()).json.rows).toHaveLength(1);
  });

  it("DV-20: a deleted record is kept apart, and a copy sent again is a duplicate, not stored", async () => {
    const s = submission();
    await submit(s);
    const id = (await byNonce(s.nonce))!._id;
    await remove(id);
    const kept = await deletedCollection(db).findOne({ _id: id });
    expect(kept).toMatchObject({ nonce: s.nonce, team: "3061", scouterId: "700001" });
    expect(typeof kept!.deletedAt).toBe("number");
    expect(await submit(s)).toEqual(["duplicate"]);
    expect(await byNonce(s.nonce)).toBeNull();
    expect((await remove(id)).status).toBe(404); // already deleted
  });

  it("RT-35: an admin makes a superseded record the one that counts, until a new one arrives", async () => {
    const first = submission({ submittedAt: 100 });
    const rescout = submission({ submittedAt: 200 });
    await submit(first, rescout);
    await edit((await byNonce(first.nonce))!._id, { action: "promote" });
    expect((await byNonce(first.nonce))!.superseded).toBe(false);
    expect((await byNonce(rescout.nonce))!.superseded).toBe(true);
    // A record sent late, scouted before the promoted one, does not overrule the admin...
    await submit(submission({ submittedAt: 50 }));
    expect((await byNonce(first.nonce))!.superseded).toBe(false);
    // ...but a new re-scout does (RT-14a).
    const another = submission({ submittedAt: 300 });
    await submit(another);
    expect((await byNonce(another.nonce))!.superseded).toBe(false);
    expect((await byNonce(first.nonce))!.superseded).toBe(true);
  });
});

// --------------------------------------------------------------------- #414

describe("AD-16 (#414): the robots nobody scouted", () => {
  const matches = [
    {
      level: "qual" as const,
      number: 1,
      key: "2026mnwi_qm1",
      red: ["3061", "254", "1678"] as [string, string, string],
      blue: ["111", "118", null] as [string, string, null],
    },
    {
      level: "qual" as const,
      number: 2,
      key: "2026mnwi_qm2",
      red: ["3061", "2", "3"] as [string, string, string],
      blue: ["4", "5", "6"] as [string, string, string],
    },
    {
      level: "playoff" as const,
      number: 1,
      key: "2026mnwi_sf1m1",
      red: ["3061", "254", "1678"] as [string, string, string],
      blue: ["111", "118", "2"] as [string, string, string],
    },
  ];
  const at = (level: "qual" | "playoff", matchNumber: number, team: string) => ({
    level,
    matchNumber,
    team,
  });
  const names = (rows: UnscoutedRow[]) => rows.map((r) => `${r.match} ${r.team} ${r.alliance}`);

  it("AD-16: each robot without a record, latest match first, up to the last match with one", () => {
    const rows = unscoutedRows([at("qual", 1, "3061"), at("qual", 1, "118")], matches, null);
    expect(names(rows)).toEqual(["Qual 1 111 blue", "Qual 1 1678 red", "Qual 1 254 red"]);
  });

  it("AD-16: a match with no record at all is listed, up to the current match", () => {
    const rows = unscoutedRows([at("qual", 1, "3061")], matches, { level: "qual", number: 2 });
    expect(names(rows).slice(0, 6)).toEqual([
      "Qual 2 6 blue",
      "Qual 2 5 blue",
      "Qual 2 4 blue",
      "Qual 2 3 red",
      "Qual 2 2 red",
      "Qual 2 3061 red",
    ]);
    expect(rows).toHaveLength(10);
    // A record in the playoffs reaches past every qualification.
    expect(unscoutedRows([at("playoff", 1, "2")], matches, null)).toHaveLength(5 + 6 + 5);
    expect(unscoutedRows([], matches, null)).toEqual([]); // nothing played yet
    expect(unscoutedRows([at("qual", 1, "3061")], [], null)).toEqual([]); // no schedule
  });

  it("AD-16: the match and team filters apply; a scouter typed matches no unscouted robot", () => {
    const rows = unscoutedRows([], matches, { level: "playoff", number: 1 });
    expect(names(filterUnscouted(rows, { ...NO_FILTERS, team: "frc254" }))).toEqual([
      "Playoff 1 254 red",
      "Qual 1 254 red",
    ]);
    expect(filterUnscouted(rows, { ...NO_FILTERS, match: "2" })).toHaveLength(6);
    expect(filterUnscouted(rows, { ...NO_FILTERS, scouter: "Alex" })).toEqual([]);
  });

  it("#414: the matches a record can move to, in order, with their robots by alliance", () => {
    expect(matchChoices([matches[2], matches[0]])).toEqual([
      {
        level: "qual",
        number: 1,
        match: "Qual 1",
        red: ["3061", "254", "1678"],
        blue: ["111", "118"],
      },
      {
        level: "playoff",
        number: 1,
        match: "Playoff 1",
        red: ["3061", "254", "1678"],
        blue: ["111", "118", "2"],
      },
    ]);
  });

  it("DV-21: a corrected record says what it was scouted as", () => {
    const [row] = editRows(
      [
        summary({
          matchNumber: 2,
          team: "4",
          correctedFrom: { level: "qual", matchNumber: 1, team: "254", at: 9 },
        }),
      ],
      new Map(),
      matches,
    );
    expect(row.correctedFrom).toEqual({ match: "Qual 1", team: "254", at: 9 });
    expect(editRows([summary({})], new Map(), matches)[0].correctedFrom).toBeNull();
  });
});

async function listing(query = "") {
  const r = await listRoute(new Request(`http://localhost/api/admin/performances${query}`));
  return (await r.json()) as { rows: EditRow[]; unscouted: UnscoutedRow[]; matches: unknown[] };
}

describe("T-5, AD-16 (#414): the list names the robots nobody scouted", () => {
  it("AD-16: up to the last match with a record, then up to the current match", async () => {
    await submit(submission());
    let json = await listing();
    expect(json.unscouted.map((u) => u.team).sort()).toEqual(["1", "2", "3", "4", "5"]);
    expect(json.matches).toHaveLength(2);
    await updateSchedule(db, event._id, { currentMatch: { level: "qual", number: 13 } });
    try {
      json = await listing();
      expect(json.unscouted.map((u) => `${u.match} ${u.team}`).slice(0, 5)).toEqual([
        "Qual 13 7",
        "Qual 13 6",
        "Qual 13 118",
        "Qual 13 1678",
        "Qual 13 254",
      ]);
    } finally {
      await updateSchedule(db, event._id, { currentMatch: null });
    }
  });
});

describe("T-5, DV-21 (#414): correcting a record's match or team", () => {
  const correct = (id: string, to: object) => edit(id, { action: "correct", ...to });

  it("#414: the record moves to the robot its scouter watched, keeps what it said, and the old robot's other record counts again", async () => {
    const first = submission({ submittedAt: 100 });
    const wrong = submission({ submittedAt: 200 });
    await submit(first, wrong);
    const id = (await byNonce(wrong.nonce))!._id;
    expect(await correct(id, { level: "qual", matchNumber: 13, team: "254" })).toEqual({
      status: 200,
      json: { ok: true },
    });
    const moved = (await byNonce(wrong.nonce))!;
    expect(moved).toMatchObject({ level: "qual", matchNumber: 13, team: "254", superseded: false });
    expect(moved.correctedFrom).toEqual({
      level: "qual",
      matchNumber: 12,
      team: "3061",
      at: expect.any(Number),
    });
    expect(moved.matchKey).toBe(`q12-3061-${wrong.nonce}`); // as the device sent it
    expect((await byNonce(first.nonce))!.superseded).toBe(false); // 3061 counts again (AD-15)
    const row = (await listing()).rows.find((r) => r.id === id)!;
    expect(row).toMatchObject({ match: "Qual 13", team: "254", alliance: "red" });
    expect(row.correctedFrom).toMatchObject({ match: "Qual 12", team: "3061" });

    // A copy sent again is a duplicate (DV-18): it does not reappear where it arrived.
    expect(await submit(wrong)).toEqual(["duplicate"]);
    expect(await performanceCollection(db).countDocuments({ nonce: wrong.nonce })).toBe(1);

    // Moved back where it arrived, it is as it was, and competes there again (RT-14a).
    await correct(id, { level: "qual", matchNumber: 12, team: "3061" });
    const back = (await byNonce(wrong.nonce))!;
    expect(back).toMatchObject({ matchNumber: 12, team: "3061", superseded: false });
    expect(back).not.toHaveProperty("correctedFrom");
    expect((await byNonce(first.nonce))!.superseded).toBe(true);
  });

  it("RT-14a: at its new robot it competes as if it had just arrived: the later record counts", async () => {
    const there = submission({ matchNumber: 13, team: "254", submittedAt: 500 });
    const moving = submission({ submittedAt: 200 });
    await submit(there, moving);
    await correct((await byNonce(moving.nonce))!._id, {
      level: "qual",
      matchNumber: 13,
      team: "254",
    });
    expect((await byNonce(there.nonce))!.superseded).toBe(false);
    expect((await byNonce(moving.nonce))!.superseded).toBe(true);
  });

  it("#414: refuses a match the schedule lacks, a team not in that match, and where it already is", async () => {
    const s = submission();
    await submit(s);
    const id = (await byNonce(s.nonce))!._id;
    const refused = async (to: object) => {
      const r = await correct(id, to);
      return [r.status, r.json.message];
    };
    expect(await refused({ level: "qual", matchNumber: 99, team: "254" })).toEqual([
      400,
      "This event's schedule has no Qual 99.",
    ]);
    expect(await refused({ level: "qual", matchNumber: 13, team: "3061" })).toEqual([
      400,
      "Team 3061 is not in Qual 13: the schedule has 254, 1678, 118, 6, 7.",
    ]);
    expect(await refused({ level: "qual", matchNumber: 12, team: "frc3061" })).toEqual([
      400,
      "The record is already Qual 12, team 3061.",
    ]);
    expect((await refused({ level: "final", matchNumber: 1, team: "1" }))[0]).toBe(400);
    expect((await byNonce(s.nonce))!).not.toHaveProperty("correctedFrom");
  });

  it("#414: a database whose schema is out of date refuses a correction, saying what to do", async () => {
    const s = submission();
    await submit(s);
    const current = validatorFor("team-match-performance");
    const old = structuredClone(current) as {
      $jsonSchema: { properties: Record<string, unknown> };
    };
    delete old.$jsonSchema.properties.correctedFrom;
    await db.command({ collMod: "teamMatchPerformances", validator: old });
    try {
      const r = await correct((await byNonce(s.nonce))!._id, {
        level: "qual",
        matchNumber: 13,
        team: "254",
      });
      expect(r).toMatchObject({
        status: 503,
        json: { error: "schema-out-of-date", message: expect.stringMatching(/dbAdmin/) },
      });
    } finally {
      await db.command({ collMod: "teamMatchPerformances", validator: current });
    }
  });
});

describe("T-5, SEC-6, SEC-6a (#414): merging a scouter added twice", () => {
  const merge = async (body: object) => {
    const r = await scoutersRoute(
      new Request("http://localhost/api/admin/scouters", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "merge", ...body }),
      }),
    );
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };

  it("SEC-6a: the second ID becomes an alias; records keep their ID and show the first's name", async () => {
    await addScouter(db, { id: "700050", name: "Sam Ortiz" });
    await addScouter(db, { id: "700051", name: "Sam Ortz" }); // added again, misspelled
    const s = submission({ scouterId: "700051" });
    await submit(s);
    expect(await merge({ keep: "700050", merge: "700051" })).toEqual({
      status: 200,
      json: { scouter: { id: "700050", name: "Sam Ortiz", aliases: ["700051"] } },
    });
    expect((await byNonce(s.nonce))!.scouterId).toBe("700051"); // no record is rewritten
    expect((await listing()).rows[0]).toMatchObject({
      scouterId: "700051",
      scouterName: "Sam Ortiz",
    });
    expect((await rosterFor(db)).map((r) => r.id)).not.toContain("700051");
    expect((await findScouter(db, "700051"))?._id).toBe("700050");
    // Adding the merged ID again finds the scouter it was merged into; it does not undo the merge.
    expect(await addScouter(db, { id: "700051", name: "Sam Ortz" })).toMatchObject({
      status: "conflict",
      scouter: { _id: "700050" },
    });
    expect(await scouterCollection(db).countDocuments({ _id: "700051" })).toBe(0);
    // A phone signed in before the merge signs in again under its ID, as the scouter kept.
    const runtime = await getRuntime();
    expect((await runtime.signIn("700051", "merge-device-1", event.joinCode!)).name).toBe(
      "Sam Ortiz",
    );
  });

  it("SEC-6a: a merged scouter's own aliases follow; refuses the same ID, an unknown one, and keeping a v5 record", async () => {
    await scouterCollection(db).insertMany([
      {
        _id: "700060",
        tenantId: "default",
        displayName: "Riley Chen",
        aliases: [],
        legacy: false,
        createdAt: 1,
      },
      {
        _id: "700061",
        tenantId: "default",
        displayName: "Riley Chen",
        aliases: ["RileyC"],
        legacy: false,
        createdAt: 1,
      },
      {
        _id: "RileyChen",
        tenantId: "default",
        displayName: "RileyChen",
        aliases: [],
        legacy: true,
        createdAt: 1,
      },
    ]);
    expect((await merge({ keep: "700060", merge: "700061" })).json).toMatchObject({
      scouter: { aliases: ["700061", "RileyC"] },
    });
    expect(await merge({ keep: "700060", merge: "700060" })).toMatchObject({ status: 400 });
    expect(await merge({ keep: "700060", merge: "700061" })).toMatchObject({ status: 404 });
    expect(await merge({ keep: "RileyChen", merge: "700060" })).toMatchObject({
      status: 400,
      json: { error: "keep-legacy" },
    });
    // The v5 record merges into the one with a student ID.
    expect((await merge({ keep: "700060", merge: "RileyChen" })).json).toMatchObject({
      scouter: { aliases: ["700061", "RileyC", "RileyChen"] },
    });
  });
});
