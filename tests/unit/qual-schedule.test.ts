/**
 * #440: the qualification schedule the demo's event is generated with (`src/generate/qual-schedule.ts`):
 * the size of a regional, every team playing as often as the others, its matches spread out, and
 * alliances that rarely repeat, as 2025ilch's schedule did.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Random } from "@/generate/random";
import { qualCount, qualSchedule } from "@/generate/qual-schedule";

const teams = (n: number) => Array.from({ length: n }, (_, i) => String(99001 + i));

/** What a schedule looks like: who plays how often, how far apart, with whom, in which colour. */
function measure(lineups: string[][]) {
  const played = new Map<string, number[]>();
  const red = new Map<string, number>();
  const partners = new Map<string, number>();
  lineups.forEach((lineup, match) => {
    lineup.forEach((team, i) => {
      played.set(team, [...(played.get(team) ?? []), match]);
      if (i < 3) red.set(team, (red.get(team) ?? 0) + 1);
    });
    for (const own of [lineup.slice(0, 3), lineup.slice(3)])
      for (const [i, a] of own.entries())
        for (const b of own.slice(i + 1)) {
          const key = [a, b].sort().join(" ");
          partners.set(key, (partners.get(key) ?? 0) + 1);
        }
  });
  const gaps = [...played.values()].flatMap((m) => m.slice(1).map((x, i) => x - m[i]));
  return {
    plays: [...played.values()].map((m) => m.length),
    minGap: Math.min(...gaps),
    partnersAtMost: Math.max(...partners.values()),
    partnersTwice: [...partners.values()].filter((n) => n > 1).length,
    colourGap: Math.max(...[...played].map(([t, m]) => Math.abs(2 * (red.get(t) ?? 0) - m.length))),
  };
}

describe("SY-12, #440: a qualification schedule like an event's", () => {
  it("2025ilch's real schedule, for comparison: 38 teams, 70 matches, 4 apart, no partners twice", () => {
    const ilch = (
      JSON.parse(readFileSync("tools/oracle/fixtures/tba/2025ilch/matches.json", "utf8")) as {
        comp_level: string;
        match_number: number;
        alliances: Record<"red" | "blue", { team_keys: string[] }>;
      }[]
    )
      .filter((m) => m.comp_level === "qm")
      .sort((a, b) => a.match_number - b.match_number)
      .map((m) => [...m.alliances.red.team_keys, ...m.alliances.blue.team_keys]);
    const real = measure(ilch);
    expect(ilch).toHaveLength(qualCount(38, 11));
    expect(real.plays.filter((n) => n === 11)).toHaveLength(36);
    expect(real.plays.filter((n) => n === 12)).toHaveLength(2);
    expect(real.minGap).toBe(4);
    expect(real.partnersTwice).toBe(0);
  });

  it("the demo's: 38 teams, 11 each, two playing a twelfth, 4 apart, partners rarely twice", () => {
    const lineups = qualSchedule(teams(38), 11, new Random("spot-demo"));
    expect(lineups).toHaveLength(70);
    const m = measure(lineups);
    expect(m.plays.filter((n) => n === 11)).toHaveLength(36);
    expect(m.plays.filter((n) => n === 12)).toHaveLength(2);
    expect(m.minGap).toBe(4);
    expect(m.partnersAtMost).toBe(2);
    expect(m.partnersTwice).toBeLessThanOrEqual(3);
    expect(m.colourGap).toBeLessThanOrEqual(4);
  });

  it.each([
    [48, 12, 6],
    [30, 10, 3],
    [60, 10, 8],
  ])("%i teams playing %i each: everyone as often, never fewer than %i apart", (n, each, gap) => {
    for (const seed of [1, 2, 3]) {
      const lineups = qualSchedule(teams(n), each, new Random(seed));
      expect(lineups).toHaveLength(qualCount(n, each));
      for (const lineup of lineups) expect(new Set(lineup).size).toBe(6);
      const m = measure(lineups);
      expect(Math.min(...m.plays)).toBe(each);
      expect(Math.max(...m.plays)).toBeLessThanOrEqual(each + 1);
      expect(m.minGap).toBeGreaterThanOrEqual(gap);
      expect(m.colourGap).toBeLessThanOrEqual(4);
    }
  });

  it("same seed, same schedule; another seed, another", () => {
    const a = qualSchedule(teams(38), 11, new Random("x"));
    expect(qualSchedule(teams(38), 11, new Random("x"))).toEqual(a);
    expect(qualSchedule(teams(38), 11, new Random("y"))).not.toEqual(a);
  });

  it("needs six different teams", () => {
    expect(() => qualSchedule(teams(5), 4, new Random(1))).toThrow("at least 6 teams");
    expect(() => qualSchedule(["1", "2", "3", "4", "5", "5"], 4, new Random(1))).toThrow("twice");
  });
});
