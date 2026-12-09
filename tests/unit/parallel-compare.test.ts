/**
 * #484: comparing a parallel run (docs/spec/21 §8). The same generated matches stand for both
 * apps: v6's records as generated, and the legacy app's as `toLegacyPerformance` writes them. Each
 * test then drops, deletes, changes or adds a record on one side and checks the report finds it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AnalysisPipelineConfig, MatchScoutingConfig } from "@/config/types";
import {
  assignmentId,
  type Assignment,
  type DeletedPerformance,
  type TeamMatchPerformance,
} from "@/data/types";
import { generate, toLegacyPerformance } from "@/generate/synthetic";
import type { V5Event, V5Performance } from "@/migrate/v5-to-v6";
import { compareParallel, type ParallelInputs } from "@/parallel/compare";

const read = <T>(...path: string[]) =>
  JSON.parse(readFileSync(join(process.cwd(), ...path), "utf8")) as T;

/** Who held each robot: its record's scouter, who finished it when the record was submitted. */
function assignmentsOf(records: readonly TeamMatchPerformance[]): Assignment[] {
  return records.map((p) => ({
    _id: assignmentId(p.eventId, p.level, p.matchNumber, p.team),
    tenantId: p.tenantId,
    eventId: p.eventId,
    level: p.level,
    matchNumber: p.matchNumber,
    team: p.team,
    holders: [
      {
        scouterId: p.scouterId ?? "123456",
        from: p.submittedAt - 160_000,
        until: p.submittedAt,
        ended: null,
        afterStart: false,
      },
    ],
  }));
}

/** A parallel run in which both apps recorded exactly the same, for a season's folder. */
function parallelRun(folder: string, matches = 12) {
  const matchScouting = read<MatchScoutingConfig>(folder, "match-scouting.json");
  const pipeline = read<AnalysisPipelineConfig>(folder, "analysis-pipeline.json");
  const { event, performances } = generate({ config: matchScouting, seed: "parallel", matches });
  const legacy = performances.map((p) => toLegacyPerformance(matchScouting, p)) as V5Performance[];
  const events: V5Event[] = [
    { _id: { $oid: event._id }, code: event.code },
    { _id: { $oid: "0123456789abcdef01234567" }, code: "2026other_practice" },
  ];
  const inputs: ParallelInputs = {
    matchScouting,
    pipeline,
    legacy: { performances: legacy, events, eventCode: event.code },
    v6: {
      event,
      performances,
      deleted: [],
      assignments: assignmentsOf(performances),
      tba: null,
    },
  };
  return { inputs, performances, legacy };
}

describe("#484: comparing a parallel run", () => {
  it("the same records on both sides: nothing lost, every count and value the same", () => {
    const { inputs, performances } = parallelRun("config");
    const report = compareParallel(inputs);
    expect(report.lostData).toBe(false);
    expect(report.legacy.records).toBe(performances.length);
    expect(report.v6.records).toBe(performances.length);
    expect(report.both).toHaveLength(performances.length);
    expect(report.both.filter((p) => p.differences.length > 0)).toEqual([]);
    expect(report.missingInV6).toEqual([]);
    expect(report.missingInLegacy).toEqual([]);
    expect(report.finishedWithoutRecord).toEqual([]);
    expect(report.values.length).toBeGreaterThan(10);
    for (const v of report.values) expect(v.equal, v.path).toBe(v.teams);
  });

  it("2025, a season whose ids carry no period: the same records compare the same", () => {
    const { inputs } = parallelRun("config/seasons/2025");
    const report = compareParallel(inputs);
    expect(report.lostData).toBe(false);
    expect(report.both.filter((p) => p.differences.length > 0)).toEqual([]);
    for (const v of report.values) expect(v.equal, v.path).toBe(v.teams);
  });

  it("a robot missing in v6 is lost; one an admin deleted in v6 is not", () => {
    const { inputs, performances } = parallelRun("config");
    const [lost, removed] = [performances[3], performances[8]];
    const deleted: DeletedPerformance = { ...removed, deletedAt: removed.submittedAt + 60_000 };
    inputs.v6 = {
      ...inputs.v6,
      performances: performances.filter((p) => p !== lost && p !== removed),
      deleted: [deleted],
    };
    const report = compareParallel(inputs);
    const robot = (p: TeamMatchPerformance) => ({ matchNumber: p.matchNumber, team: p.team });
    expect(report.missingInV6).toEqual([robot(lost)]);
    expect(report.deletedInV6).toEqual([robot(removed)]);
    // Its scouter finished the match, so the second rule finds it too.
    expect(report.finishedWithoutRecord).toEqual([
      { ...robot(lost), scouterIds: [lost.scouterId] },
    ]);
    expect(report.lostData).toBe(true);
  });

  it("a robot missing in the legacy app's data is the legacy app's loss, not v6's", () => {
    const { inputs, legacy, performances } = parallelRun("config");
    inputs.legacy = { ...inputs.legacy, performances: legacy.slice(1) };
    const report = compareParallel(inputs);
    expect(report.missingInLegacy).toEqual([
      { matchNumber: performances[0].matchNumber, team: performances[0].team },
    ]);
    expect(report.lostData).toBe(false);
  });

  it("a robot a v6 scouter finished with no record is lost; one still held, or released, is not", () => {
    const { inputs, performances } = parallelRun("config");
    const [p] = performances;
    const held = (team: string, holder: Partial<Assignment["holders"][number]>): Assignment => ({
      ...assignmentsOf([p])[0],
      _id: assignmentId(p.eventId, "qual", 13, team),
      matchNumber: 13,
      team,
      holders: [{ ...assignmentsOf([p])[0].holders[0], ...holder }],
    });
    inputs.v6 = {
      ...inputs.v6,
      assignments: [
        ...inputs.v6.assignments,
        held("111", { scouterId: "222333" }),
        held("222", { scouterId: "444555", until: null }),
        held("333", { scouterId: "666777", ended: "released" }),
      ],
    };
    const report = compareParallel(inputs);
    expect(report.finishedWithoutRecord).toEqual([
      { matchNumber: 13, team: "111", scouterIds: ["222333"] },
    ]);
    expect(report.stillHeld).toEqual([{ matchNumber: 13, team: "222", scouterIds: ["444555"] }]);
    expect(report.lostData).toBe(true);
  });

  it("different counts are shown button by button, and the analysis values side by side", () => {
    const { inputs, performances } = parallelRun("config");
    const changed = performances[5];
    const extra = changed.actions.find((a) => a.id !== "startMatch") ?? changed.actions[0];
    inputs.v6 = {
      ...inputs.v6,
      performances: performances.map((p) =>
        p === changed ? { ...p, actions: [...p.actions, extra] } : p,
      ),
    };
    const report = compareParallel(inputs);
    const pair = report.both.find(
      (b) => b.matchNumber === changed.matchNumber && b.team === changed.team,
    )!;
    const before = changed.actions.filter((a) => a.id === extra.id).length;
    expect(pair.differences).toEqual([{ id: extra.id, legacy: before, v6: before + 1 }]);
    expect(pair.v6Actions).toBe(pair.legacyActions + 1);
    const moved = report.values.filter((v) => v.equal < v.teams);
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.every((v) => v.largest?.team === changed.team)).toBe(true);
    expect(report.lostData).toBe(false);
  });

  it("only the qualification matches asked for; playoffs are counted apart", () => {
    const { inputs, performances } = parallelRun("config");
    const playoff = performances.find((p) => p.matchNumber === 4)!;
    inputs.v6 = {
      ...inputs.v6,
      performances: performances.map((p) => (p === playoff ? { ...p, level: "playoff" } : p)),
    };
    inputs.matches = { from: 3, to: 5 };
    const report = compareParallel(inputs);
    const inRange = performances.filter((p) => p.matchNumber >= 3 && p.matchNumber <= 5);
    expect(report.legacy.records).toBe(inRange.length);
    expect(report.v6.records).toBe(inRange.length - 1);
    expect(report.v6.playoffs).toBe(1);
    // The legacy app records playoffs as qualifications, so its copy of that one is unmatched.
    expect(report.missingInV6).toEqual([{ matchNumber: 4, team: playoff.team }]);
    expect(report.both.every((b) => b.matchNumber >= 3 && b.matchNumber <= 5)).toBe(true);
  });

  it("names the legacy app's events when the one asked for isn't there", () => {
    const { inputs } = parallelRun("config", 2);
    inputs.legacy = { ...inputs.legacy, eventCode: "2026xyz_practice" };
    expect(() => compareParallel(inputs)).toThrow(
      /no event 2026xyz_practice\. Its events: 2026syn_synthetic, 2026other_practice/,
    );
  });
});
