/**
 * T-3/T-5: the v5 → v6 migration, run against the real event exports the behavioral oracle
 * uses (tools/oracle/fixtures/db). These are the two seasons the migration has to cover
 * (DM-7g), so "it works" means "it works on this data", not on a hand-made document.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { migrate, scouterKey, type V5Event, type V5Performance } from "@/migrate/v5-to-v6";
import { validateDocument } from "@/data/validate";
import { DEFAULT_TENANT } from "@/data/types";
import { isTeamKey } from "@/data/team";
import type { MatchScoutingConfig } from "@/config/types";

const root = process.cwd();
const read = (...p: string[]) => JSON.parse(readFileSync(join(root, ...p), "utf8"));
const NOW = 1758000000000;

const seasons = {
  2025: {
    dump: "2025Reefscape",
    config: ["config", "seasons", "2025", "match-scouting.json"],
    golden: null as string | null,
  },
  2026: {
    dump: "2026Rebuilt",
    config: ["config", "match-scouting.json"],
    golden: "2026mnwi_official-v5",
  },
};

const run = (season: keyof typeof seasons) => {
  const s = seasons[season];
  return migrate(
    {
      performances: read(
        "tools",
        "oracle",
        "fixtures",
        "db",
        `${s.dump}.teamMatchPerformances.json`,
      ) as V5Performance[],
      events: read("tools", "oracle", "fixtures", "db", `${s.dump}.events.json`) as V5Event[],
    },
    { config: read(...s.config) as MatchScoutingConfig, now: NOW },
  );
};

const migrated2025 = run(2025);
const migrated2026 = run(2026);

describe.each([
  ["2025", migrated2025],
  ["2026", migrated2026],
])("%s export migrates to valid v6 documents", (_name, result) => {
  it("produces documents that all pass their schema", () => {
    for (const kind of ["team-match-performance", "event", "scouter"] as const) {
      const documents =
        kind === "team-match-performance"
          ? result.performances
          : kind === "event"
            ? result.events
            : result.scouters;
      const bad = documents
        .map((d) => ({ id: (d as { _id: string })._id, issues: validateDocument(kind, d).issues }))
        .filter((r) => r.issues.length > 0);
      expect(bad).toEqual([]);
    }
  });

  it("carries the tenant on every document", () => {
    for (const d of [...result.performances, ...result.events, ...result.scouters]) {
      expect(d.tenantId).toBe(DEFAULT_TENANT);
    }
  });

  it("DM-1a: stores team keys as strings and drops per-action ids", () => {
    for (const p of result.performances) {
      expect(isTeamKey(p.team)).toBe(true);
      expect(typeof p.matchNumber).toBe("number");
      for (const a of p.actions) expect(a).not.toHaveProperty("_id");
    }
  });

  it("places every action, or leaves it explicitly pre-match", () => {
    for (const p of result.performances) {
      for (const a of p.actions) {
        expect(a.phase === null || typeof a.phase === "string").toBe(true);
        expect(Number.isFinite(a.ts)).toBe(true);
      }
    }
  });

  it("keeps the v5 de-duplication key verbatim", () => {
    for (const p of result.performances) {
      expect(p.matchKey.endsWith(p.nonce)).toBe(true);
    }
  });
});

describe("DM-7g: 2026 migration against the oracle", () => {
  const { report } = migrated2026;

  it("explains every action id in real data from the configuration alone", () => {
    // The catalog layer is gone, so this is the proof that derived ids cover reality (F-4).
    expect(report.unknownActionIds).toEqual([]);
  });

  it("marks exactly the duplicates the legacy pipeline collapsed", () => {
    const golden = read("tools", "oracle", "golden", seasons[2026].golden!, "report.json") as {
      tmpCount: number;
      derivedTmpCount: number;
    };
    expect(report.performances).toBe(golden.tmpCount);
    expect(report.performances - report.supersededPerformances).toBe(golden.derivedTmpCount);
  });

  it("finds the one action whose id and clock disagree", () => {
    // A rating recorded with the auto prefix at a teleop timestamp: one action in ten thousand,
    // reported rather than silently corrected.
    expect(report.placementMismatches).toHaveLength(1);
    expect(report.placementMismatches[0]).toMatchObject({
      fromId: "auto",
      fromClock: "teleop",
      count: 1,
    });
  });

  it("merges spelling variants of the same scouter and reports them", () => {
    expect(report.mergedScouters.length).toBeGreaterThan(0);
    for (const merged of report.mergedScouters) {
      expect(merged.spellings.length).toBeGreaterThan(1);
      for (const spelling of merged.spellings) expect(scouterKey(spelling)).toBe(merged.id);
    }
    expect(result2026Ids()).toContain("ishnapilgulwar");
  });

  function result2026Ids() {
    return migrated2026.scouters.map((s) => s._id);
  }

  it("#326: a shift's index is the clock slot; the kind comes from the id", () => {
    const config = read("config", "match-scouting.json") as MatchScoutingConfig;
    const one = (actionQueue: { id: string; ts: number }[]) =>
      migrate(
        {
          performances: [
            {
              _id: { $oid: "c".repeat(24) },
              timestamp: { $numberLong: "1772809355374" },
              clientVersion: "1.0",
              scouterId: "Ada",
              robotNumber: 3061,
              matchNumber: 1,
              eventNumber: { $oid: "d".repeat(24) },
              matchId: "1-3061-Ada-x",
              matchId_rand: "x",
              actionQueue,
            },
          ],
          events: [{ _id: { $oid: "d".repeat(24) }, code: "2026mnwi_official" }],
        },
        { config, now: NOW },
      );
    // Shifts start at 130 s and last 25 s: slot 1 is 130-105 s, slot 3 is 80-55 s.
    const r = one([
      { id: "activeShift1StopShooting", ts: 120000 }, // first active shift, slot 1: fits
      { id: "activeShift2StopShooting", ts: 70000 }, // second active shift, slot 3: fits
      { id: "activeShift2Passing", ts: 100000 }, // second active shift in slot 2: a late press
      { id: "inactiveShift3Storing", ts: 40000 }, // a toggle pressed again, slot 4
    ]);
    expect(r.performances[0].actions.map((a) => [a.id, a.segmentKind, a.segmentIndex])).toEqual([
      ["StopShooting", "active", 1],
      ["StopShooting", "active", 3],
      ["Passing", "active", 2],
      ["Storing", "inactive", 4],
    ]);
    expect(r.report.shiftNumbering).toEqual({
      actions: 4,
      disagree: 2,
      performances: ["c".repeat(24)],
    });
  });

  it("reports how often real v5 shift numbers do not fit the clock (#326)", () => {
    const n = migrated2026.report.shiftNumbering;
    expect([n.actions, n.disagree, n.performances.length]).toEqual([6479, 333, 175]);
    // A typical game has no shifts.
    expect(migrated2025.report.shiftNumbering).toEqual({
      actions: 0,
      disagree: 0,
      performances: [],
    });
  });

  it("resolves shift segments from the composite ids", () => {
    const shifts = migrated2026.performances
      .flatMap((p) => p.actions)
      .filter((a) => a.segment === "shift");
    expect(shifts.length).toBeGreaterThan(100);
    for (const a of shifts) {
      expect(["active", "inactive"]).toContain(a.segmentKind);
      expect(a.segmentIndex).toBeGreaterThanOrEqual(1);
      expect(a.segmentIndex).toBeLessThanOrEqual(4);
      expect(a.phase).toBe("teleop");
    }
  });
});

describe("2025 migration", () => {
  it("recovers phases from the clock, because 2025 ids carry no prefix", () => {
    const actions = migrated2025.performances.flatMap((p) => p.actions);
    const phases = new Set(actions.map((a) => a.phase));
    expect(phases).toContain("auto");
    expect(phases).toContain("teleop");
    // no segments existed in 2025
    expect(actions.every((a) => a.segment === null)).toBe(true);
  });

  it("keeps the hand-written period in the button id untouched", () => {
    const ids = new Set(migrated2025.performances.flatMap((p) => p.actions).map((a) => a.id));
    expect([...ids].some((id) => id.startsWith("teleop"))).toBe(true);
  });

  it("builds a scouter record per person", () => {
    expect(migrated2025.scouters.length).toBeGreaterThan(20);
    for (const s of migrated2025.scouters) {
      expect(s.legacy).toBe(true);
      expect(s._id).toBe(scouterKey(s.displayName));
      expect(s.createdAt).toBe(NOW);
    }
  });
});

describe("migration edge cases", () => {
  const baseEvent: V5Event = { _id: { $oid: "b".repeat(24) }, code: "2026joh_official" };
  const base: V5Performance = {
    _id: { $oid: "a".repeat(24) },
    timestamp: { $numberLong: "1772809355374" },
    clientVersion: "1.0",
    scouterId: "qrcode",
    robotNumber: "3061" as unknown as number,
    matchNumber: 7,
    eventNumber: { $oid: "b".repeat(24) },
    matchId: "7-3061-qrcode-xyz",
    matchId_rand: "xyz",
    actionQueue: [{ id: "autoAttemptL1", ts: 150000 }],
  };

  it("#416: leaves out a record with no match or no team, and lists it; other bad values stay in", () => {
    const config = read("config", "match-scouting.json") as MatchScoutingConfig;
    const event: V5Event = { _id: { $oid: "b".repeat(24) }, code: "2026joh_official" };
    const noMatch = {
      ...base,
      _id: { $oid: "1".repeat(24) },
      matchNumber: 0,
      scouterId: "AlexRivera",
    };
    const noTeam = { ...base, _id: { $oid: "2".repeat(24) }, robotNumber: 0, actionQueue: [] };
    const { performances, scouters, report } = migrate(
      { performances: [base, noMatch, noTeam], events: [event] },
      { config, now: NOW },
    );
    expect(performances.map((p) => p._id)).toEqual(["a".repeat(24)]);
    expect(scouters).toEqual([]); // the blank record's scouter is not made
    expect(report).toMatchObject({ v5Performances: 3, performances: 1, actions: 1 });
    expect(report.leftOut.blank).toEqual([
      {
        id: "1".repeat(24),
        event: "2026joh_official",
        matchNumber: 0,
        team: "3061",
        actions: 1,
        submittedAt: 1772809355374,
      },
      {
        id: "2".repeat(24),
        event: "2026joh_official",
        matchNumber: 7,
        team: "0",
        actions: 0,
        submittedAt: 1772809355374,
      },
    ]);
    // A team that is not a team number is not "blank": validation reports it.
    const odd = migrate(
      { performances: [{ ...base, robotNumber: 123456 }], events: [event] },
      { config, now: NOW },
    );
    expect(odd.performances).toHaveLength(1);
    expect(odd.report.leftOut.blank).toEqual([]);
  });

  it("#416, ST-10: a record whose event v5 lacks is left out and named by what it holds", () => {
    const config = read("config", "match-scouting.json") as MatchScoutingConfig;
    const event: V5Event = { _id: { $oid: "b".repeat(24) }, code: "2025ilch_official" };
    const record = (id: string, eventNumber: V5Performance["eventNumber"]) => ({
      ...base,
      _id: { $oid: id.repeat(24) },
      eventNumber,
    });
    const noField: V5Performance = record("1", undefined);
    delete noField.eventNumber;
    const { performances, report } = migrate(
      {
        performances: [
          base,
          noField,
          record("2", null),
          record("3", 2), // v4 stored an integer
          record("4", { $oid: "e".repeat(24) }), // an event since deleted
          { ...record("5", undefined), matchNumber: 0 }, // listed once, as blank
        ],
        events: [event],
      },
      { config, now: NOW },
    );
    expect(performances.map((p) => p._id)).toEqual(["a".repeat(24)]);
    expect(report.leftOut.withoutEvent.map((b) => [b.id[0], b.event])).toEqual([
      ["1", "none"],
      ["2", "none"],
      ["3", "2"],
      ["4", "e".repeat(24)],
    ]);
    expect(report.leftOut.blank.map((b) => [b.id[0], b.event])).toEqual([["5", "none"]]);
    expect(report).toMatchObject({ v5Performances: 6, performances: 1 });
  });

  it("#416: --season skips other years' events and leaves out records submitted in another", () => {
    const config = read("config", "seasons", "2025", "match-scouting.json") as MatchScoutingConfig;
    const real: V5Event = { _id: { $oid: "b".repeat(24) }, code: "2025cur_official" };
    const old: V5Event = { _id: { $oid: "c".repeat(24) }, code: "2024joh_training" };
    const at = (id: string, iso: string, eventId = "b") => ({
      ...base,
      _id: { $oid: id.repeat(24) },
      eventNumber: { $oid: eventId.repeat(24) },
      timestamp: Date.parse(iso),
    });
    const { events, performances, report } = migrate(
      {
        performances: [
          at("1", "2025-04-17T15:00:00Z"),
          at("2", "2025-12-31T23:59:59Z"), // the year is UTC's
          at("3", "2023-03-06T23:32:08Z"), // an old game's record under this season's event
          at("4", "2026-01-19T16:23:05Z"), // testing for the next season
          at("5", "2024-04-18T12:00:00Z", "c"),
        ],
        events: [real, old],
      },
      { config, now: NOW, season: 2025 },
    );
    expect(events.map((e) => e.code)).toEqual(["2025cur_official"]);
    expect(performances.map((p) => p._id[0])).toEqual(["1", "2"]);
    expect(report.leftOut.outsideSeason.map((b) => [b.id[0], b.event])).toEqual([
      ["3", "2025cur_official"],
      ["4", "2025cur_official"],
    ]);
    expect(report.leftOut.skippedEvents).toEqual([{ code: "2024joh_training", records: 1 }]);
    // Without a season, nothing is left out for its year.
    const all = migrate(
      { performances: [at("3", "2023-03-06T23:32:08Z")], events: [real] },
      { config, now: NOW },
    );
    expect(all.performances).toHaveLength(1);
  });

  it("#416: skips the events named, with their records, their scouters and their unknown ids", () => {
    const config = read("config", "match-scouting.json") as MatchScoutingConfig;
    const test: V5Event = { _id: { $oid: "c".repeat(24) }, code: "2025ilch_SPOT_TestData" };
    const empty: V5Event = { _id: { $oid: "d".repeat(24) }, code: "2026joh_offical" };
    const real: V5Event = { _id: { $oid: "b".repeat(24) }, code: "2026joh_official" };
    const inTest = {
      ...base,
      _id: { $oid: "3".repeat(24) },
      eventNumber: { $oid: "c".repeat(24) },
      scouterId: "TestOnly",
      actionQueue: [{ id: "collecting", ts: 100000 }],
    };
    const { events, performances, scouters, report } = migrate(
      { performances: [base, inTest], events: [test, empty, real] },
      { config, now: NOW, skipEvents: ["2025ilch_SPOT_TestData", "2026joh_offical"] },
    );
    expect(events.map((e) => e.code)).toEqual(["2026joh_official"]);
    expect(performances).toHaveLength(1);
    expect(scouters).toEqual([]);
    expect(report.unknownActionIds).toEqual([]);
    expect(report.leftOut.skippedEvents).toEqual([
      { code: "2025ilch_SPOT_TestData", records: 1 },
      { code: "2026joh_offical", records: 0 },
    ]);
    expect(report).toMatchObject({ v5Performances: 2, performances: 1 });
  });

  it("treats a scanned QR record as sourced from QR, with no scouter", () => {
    const { performances } = migrate(
      { performances: [base], events: [baseEvent] },
      { config: read("config", "match-scouting.json") as MatchScoutingConfig, now: NOW },
    );
    expect(performances[0].source).toBe("qr");
    expect(performances[0].scouterId).toBeNull();
    expect(performances[0].team).toBe("3061");
    expect(performances[0].submittedAt).toBe(1772809355374);
  });

  it("carries a v5 flag over as a human flag", () => {
    const { performances } = migrate(
      { performances: [{ ...base, flagged: true }], events: [baseEvent] },
      { config: read("config", "match-scouting.json") as MatchScoutingConfig, now: NOW },
    );
    expect(performances[0].flag).toMatchObject({ flagged: true, source: "human" });
  });

  it("splits an event code that contains underscores in its label", () => {
    const { events } = migrate(
      {
        performances: [],
        events: [{ _id: { $oid: "c".repeat(24) }, code: "2025ilch_SPOT_TestData" }],
      },
      { config: read("config", "match-scouting.json") as MatchScoutingConfig, now: NOW },
    );
    expect(events[0]).toMatchObject({ tbaKey: "2025ilch", label: "SPOT_TestData" });
    expect(validateDocument("event", events[0]).issues).toEqual([]);
  });
});
