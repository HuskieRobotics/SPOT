/**
 * #486: checking an event scouted on v6 alone (docs/spec/21 §8). Generated matches stand for the
 * event; TBA's copy and v6's schedule are built from the same lineups. Each test then removes,
 * holds, releases or deletes a robot's record and checks the report puts it in the right group.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { TbaMatch } from "@/analysis/enrichment/tba";
import type { MatchScoutingConfig } from "@/config/types";
import {
  assignmentId,
  type Assignment,
  type Holder,
  type Schedule,
  type ScheduledMatch,
  type TeamMatchPerformance,
} from "@/data/types";
import { generate } from "@/generate/synthetic";
import { checkV6Alone, type V6AloneInputs } from "@/parallel/v6-alone";

const config = JSON.parse(
  readFileSync("config/match-scouting.json", "utf8"),
) as MatchScoutingConfig;

/** Each match's six teams, red's then blue's, in the order the generator played them. */
function lineups(records: readonly TeamMatchPerformance[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const p of records) out.set(p.matchNumber, [...(out.get(p.matchNumber) ?? []), p.team]);
  return out;
}

function finished(p: TeamMatchPerformance, more: Partial<Holder> = {}): Assignment {
  return {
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
        ...more,
      },
    ],
  };
}

/** An event of 12 matches, all scouted, with TBA's results for every one. */
function event() {
  const { event, performances } = generate({ config, seed: "v6-alone", matches: 12 });
  const teams = lineups(performances);
  const tba: TbaMatch[] = [...teams].map(([n, six]) => ({
    comp_level: "qm",
    match_number: n,
    alliances: {
      red: { team_keys: six.slice(0, 3).map((t) => `frc${t}`) },
      blue: { team_keys: six.slice(3).map((t) => `frc${t}`) },
    },
    score_breakdown: { red: {}, blue: {} },
  }));
  const scheduled: ScheduledMatch[] = [...teams].map(([n, six]) => ({
    level: "qual",
    number: n,
    key: `${event.tbaKey}_qm${n}`,
    red: [six[0], six[1], six[2]],
    blue: [six[3], six[4], six[5]],
  }));
  const schedule: Schedule = {
    _id: event._id,
    tenantId: event.tenantId,
    eventId: event._id,
    tba: { matches: scheduled, fetchedAt: 0 },
    manual: [],
    currentMatch: { level: "qual", number: 12 },
    updatedAt: 0,
  };
  const inputs: V6AloneInputs = {
    event,
    performances,
    deleted: [],
    assignments: performances.map((p) => finished(p)),
    tba: { matches: tba },
    schedule,
  };
  return { inputs, performances, tba, schedule };
}

const robot = (p: TeamMatchPerformance) => ({ matchNumber: p.matchNumber, team: p.team });

describe("#486: an event scouted on v6 alone", () => {
  it("every robot recorded: nothing lost, checked against TBA's results", () => {
    const { inputs, performances } = event();
    const report = checkV6Alone(inputs);
    expect(report.reference).toEqual({ source: "tba", matches: 12, through: null });
    expect(report.expected).toBe(performances.length);
    expect(report.recorded).toBe(performances.length);
    expect(report.lostData).toBe(false);
  });

  it("finished or still held with no record is lost; never held, or released, is a staffing gap", () => {
    const { inputs, performances } = event();
    const [a, b, c, d] = [performances[2], performances[9], performances[20], performances[31]];
    inputs.performances = performances.filter((p) => ![a, b, c, d].includes(p));
    inputs.assignments = inputs.assignments
      .filter((x) => x.team !== d.team || x.matchNumber !== d.matchNumber)
      .map((x) =>
        x.team === b.team && x.matchNumber === b.matchNumber
          ? finished(b, { until: null })
          : x.team === c.team && x.matchNumber === c.matchNumber
            ? finished(c, { ended: "released" })
            : x,
      );
    const report = checkV6Alone(inputs);
    expect(report.finishedWithoutRecord).toEqual([{ ...robot(a), scouterIds: [a.scouterId] }]);
    expect(report.stillHeld).toEqual([{ ...robot(b), scouterIds: [b.scouterId] }]);
    expect(report.notScouted).toEqual([robot(c), robot(d)]);
    expect(report.recorded).toBe(performances.length - 4);
    expect(report.lostData).toBe(true);
  });

  it("a record an admin deleted is not lost", () => {
    const { inputs, performances } = event();
    const gone = performances[7];
    inputs.performances = performances.filter((p) => p !== gone);
    inputs.deleted = [{ ...gone, deletedAt: gone.submittedAt + 1 }];
    const report = checkV6Alone(inputs);
    expect(report.deleted).toEqual([robot(gone)]);
    expect(report.lostData).toBe(false);
  });

  it("only matches TBA has a result for; a match not yet played isn't expected", () => {
    const { inputs, tba } = event();
    inputs.tba = {
      matches: tba.map((m) => (m.match_number > 10 ? { ...m, score_breakdown: null } : m)),
    };
    inputs.performances = inputs.performances.filter((p) => p.matchNumber <= 10);
    const report = checkV6Alone(inputs);
    expect(report.reference).toEqual({ source: "tba", matches: 10, through: null });
    expect(report.lostData).toBe(false);
  });

  it("without TBA's results, v6's schedule through the match v6 is on", () => {
    const { inputs, performances } = event();
    inputs.tba = null;
    inputs.schedule = { ...inputs.schedule!, currentMatch: { level: "qual", number: 8 } };
    // Matches 9 to 12 haven't been played: no records, no holders.
    inputs.performances = performances.filter((p) => p.matchNumber <= 8);
    inputs.assignments = inputs.assignments.filter((a) => a.matchNumber <= 8);
    const report = checkV6Alone(inputs);
    expect(report.reference).toEqual({ source: "tba-schedule", matches: 8, through: 8 });
    expect(report.expected).toBe(inputs.performances.length);
    expect(report.lostData).toBe(false);

    // On a playoff, every qualification match counts.
    inputs.schedule = { ...inputs.schedule, currentMatch: { level: "playoff", number: 1 } };
    const after = checkV6Alone(inputs);
    expect(after.reference.through).toBe(12);
    expect(after.notScouted).toHaveLength(performances.length - inputs.performances.length);
  });

  it("the matches an admin typed win over TBA's schedule, as they do for scouting (AD-8)", () => {
    const { inputs, schedule } = event();
    inputs.tba = null;
    inputs.schedule = {
      ...schedule,
      manual: schedule.tba!.matches.slice(0, 3),
      currentMatch: { level: "qual", number: 3 },
    };
    const report = checkV6Alone(inputs);
    expect(report.reference).toEqual({ source: "manual-schedule", matches: 3, through: 3 });
  });

  it("no TBA results and no current match: nothing to check against", () => {
    const { inputs } = event();
    inputs.tba = null;
    inputs.schedule = { ...inputs.schedule!, currentMatch: null };
    const report = checkV6Alone(inputs);
    expect(report.reference.source).toBe("none");
    expect(report.expected).toBe(0);
  });

  it("--matches narrows the check, and a record for a team not in its match is listed", () => {
    const { inputs, performances } = event();
    const inFour = performances.find((p) => p.matchNumber === 4)!;
    const wrong = { ...inFour, team: "9876", _id: "ffffffffffffffffffffffff" };
    inputs.performances = [...performances, wrong];
    inputs.matches = { from: 3, to: 5 };
    const report = checkV6Alone(inputs);
    const inRange = performances.filter((p) => p.matchNumber >= 3 && p.matchNumber <= 5);
    expect(report.expected).toBe(inRange.length);
    expect(report.notInReference).toEqual([robot(wrong)]);
    expect(report.lostData).toBe(false);
  });
});
