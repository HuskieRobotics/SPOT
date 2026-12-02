/**
 * A qualification schedule like an FRC event's (#440), for the demo's generated event:
 *
 * - Every team plays the same number of matches. When the slots don't divide evenly, the last
 *   match is filled by a few teams playing once more, as two teams did at 2025ilch (38 teams,
 *   11 matches each, 70 qualifications).
 * - A team's matches are spread through the event: each match takes the teams that have played
 *   least, and among those, the ones that played longest ago come first, so a team waits for most
 *   of the field before it plays again (at 2025ilch, never fewer than 4 matches apart).
 * - Alliances are drawn so that partners and opponents rarely repeat, and each team is red about
 *   as often as blue.
 *
 * Not FIRST's own scheduler: a greedy draw that reads like an event's schedule. Same seed, same
 * schedule.
 */
import type { TeamKey } from "@/data/team";
import type { Random } from "./random";

const ROBOTS = 6;
const ALLIANCE = 3;
/** Drawn lineups compared for each match; the one whose alliances repeat least is kept. */
const DRAWS = 50;
/**
 * What a repeat costs. Partners twice is what a schedule avoids most: 2025ilch had none, and
 * these weights leave the demo's schedule one; opponents meet two or three times at any event.
 */
const PARTNERS_AGAIN = 20;
const OPPONENTS_AGAIN = 1;
const SAME_COLOUR = 0.5;

/** How many qualifications `teams` teams playing `matchesPerTeam` each need: six to a match. */
export function qualCount(teams: number, matchesPerTeam: number): number {
  return Math.ceil((teams * matchesPerTeam) / ROBOTS);
}

/** Every way to split six teams into red and blue alliances of three, as positions 0 to 5. */
const SPLITS: number[][] = (() => {
  const splits: number[][] = [];
  for (let a = 1; a < ROBOTS; a++) for (let b = a + 1; b < ROBOTS; b++) splits.push([0, a, b]); // team 0 is always red here
  return splits.flatMap((red) => {
    const blue = [...Array(ROBOTS).keys()].filter((i) => !red.includes(i));
    return [
      [...red, ...blue],
      [...blue, ...red],
    ];
  });
})();

/**
 * Each qualification's six teams, red's three then blue's. `teams` are the event's teams; each
 * plays `matchesPerTeam` matches, a few once more to fill the last match.
 */
export function qualSchedule(
  teams: readonly TeamKey[],
  matchesPerTeam: number,
  random: Random,
): TeamKey[][] {
  if (new Set(teams).size !== teams.length) throw new Error("A team is listed twice.");
  if (teams.length < ROBOTS) throw new Error(`A schedule needs at least ${ROBOTS} teams.`);
  const count = qualCount(teams.length, matchesPerTeam);
  // How far apart a team's matches should be: most of a round, the matches it takes every team
  // to play once (2025ilch: 38 teams, 6 matches a round, never fewer than 4 apart).
  const spacing = Math.max(1, Math.floor(teams.length / ROBOTS) - 2);

  const plays = new Map(teams.map((t) => [t, 0]));
  const last = new Map(teams.map((t) => [t, Number.NEGATIVE_INFINITY]));
  const red = new Map(teams.map((t) => [t, 0]));
  const met = new Map<string, number>();
  const pair = (kind: "with" | "against", a: TeamKey, b: TeamKey) =>
    a < b ? `${kind} ${a} ${b}` : `${kind} ${b} ${a}`;
  const times = (key: string) => met.get(key) ?? 0;

  /** How much a lineup (red then blue) repeats what the schedule already has. */
  function cost(lineup: TeamKey[]): number {
    let total = 0;
    const alliances = [lineup.slice(0, ALLIANCE), lineup.slice(ALLIANCE)];
    for (const [i, own] of alliances.entries()) {
      const other = alliances[1 - i];
      for (const [j, a] of own.entries()) {
        for (const b of own.slice(j + 1)) total += PARTNERS_AGAIN * times(pair("with", a, b));
        if (i === 0) for (const b of other) total += OPPONENTS_AGAIN * times(pair("against", a, b));
        // Red as often as blue: playing a colour again costs a little.
        const asRed = red.get(a)!;
        const asBlue = plays.get(a)! - asRed;
        total += SAME_COLOUR * Math.max(0, i === 0 ? asRed - asBlue : asBlue - asRed);
      }
    }
    return total;
  }

  const schedule: TeamKey[][] = [];
  for (let match = 0; match < count; match++) {
    let best: { lineup: TeamKey[]; cost: number } | null = null;
    for (let draw = 0; draw < DRAWS; draw++) {
      // Least played first; then those that waited long enough; then at random.
      const six = teams
        .map((team) => ({
          team,
          plays: plays.get(team)!,
          soon: match - last.get(team)! < spacing ? 1 : 0,
          roll: random.next(),
        }))
        .sort((a, b) => a.plays - b.plays || a.soon - b.soon || a.roll - b.roll)
        .slice(0, ROBOTS)
        .map((c) => c.team);
      for (const split of SPLITS) {
        const lineup = split.map((i) => six[i]);
        const c = cost(lineup);
        if (!best || c < best.cost) best = { lineup, cost: c };
      }
    }
    // Stations within each alliance at random.
    const lineup = [
      ...random.shuffle(best!.lineup.slice(0, ALLIANCE)),
      ...random.shuffle(best!.lineup.slice(ALLIANCE)),
    ];
    for (const [i, team] of lineup.entries()) {
      plays.set(team, plays.get(team)! + 1);
      last.set(team, match);
      if (i < ALLIANCE) red.set(team, red.get(team)! + 1);
    }
    const [r, b] = [lineup.slice(0, ALLIANCE), lineup.slice(ALLIANCE)];
    for (const own of [r, b])
      for (const [j, x] of own.entries())
        for (const y of own.slice(j + 1))
          met.set(pair("with", x, y), times(pair("with", x, y)) + 1);
    for (const x of r)
      for (const y of b) met.set(pair("against", x, y), times(pair("against", x, y)) + 1);
    schedule.push(lineup);
  }
  return schedule;
}
