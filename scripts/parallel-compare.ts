#!/usr/bin/env tsx
/**
 * Compare a parallel run (#484, docs/spec/21 §8): one event scouted on the legacy app (v5, or
 * v4.2.0 for 2025) and on v6. It says, robot by robot, what each app has, and whether v6 lost
 * data; then each record's actions and each team's analysis values, side by side.
 *
 *   npm run parallel:compare -- --event <code> [--legacy-event <code>] [--config <folder>]
 *                               [--matches <from>-<to>] [--show <n>] [--json <file>]
 *                               [--performances <file> --events <file>] [--backup <file>]
 *
 * With --v6-only (#486), an event scouted on v6 alone is checked against TBA's results, or v6's
 * own schedule when TBA has none (src/parallel/v6-alone.ts). It needs no legacy data and no
 * configuration:
 *
 *   npm run parallel:compare -- --v6-only --event <code> [--matches <from>-<to>] [--backup <file>]
 *
 * The legacy app's data is its database at V5_MONGODB_URI, or a `mongoexport` of it
 * (--performances, --events). v6's is its database at MONGODB_URI, or a backup file (--backup,
 * from the settings page or `npm run backup`). Both are only read. The addresses come from the
 * environment, never the command line, where the shell would keep their passwords.
 *
 * Exit 1 if v6 lost data, 2 if the command can't run (a missing file, a database that doesn't
 * answer, an event that isn't there). The JSON report names scouters by student ID: keep it out of
 * the repository.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeBackup } from "../src/backup/backup";
import type { AnalysisPipelineConfig, MatchScoutingConfig } from "../src/config/types";
import { assertValid } from "../src/config/validate";
import type {
  Assignment,
  DeletedPerformance,
  SpotEvent,
  Schedule,
  TbaData,
  TeamMatchPerformance,
} from "../src/data/types";
import { COLLECTIONS } from "../src/data/validate";
import { findEventByCode } from "../src/db/events";
import { deletedCollection, performanceCollection } from "../src/db/performances";
import { getSchedule } from "../src/db/schedules";
import { assignmentCollection } from "../src/db/sessions";
import { getTbaData } from "../src/db/tba-data";
import { readV5Database } from "../src/migrate/write";
import type { V5Event, V5Performance } from "../src/migrate/v5-to-v6";
import {
  compareParallel,
  type HeldRobot,
  type ParallelInputs,
  type ParallelReport,
  type RobotMatch,
} from "../src/parallel/compare";
import { checkV6Alone, type V6AloneReport } from "../src/parallel/v6-alone";
import { connect, fail, place, placeOf } from "./database";

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

const USAGE = `usage: npm run parallel:compare -- --event <code> [--legacy-event <code>]
         [--config <folder>] [--matches <from>-<to>] [--show <n>] [--json <file>]
         [--performances <file> --events <file>] [--backup <file>]
       npm run parallel:compare -- --v6-only --event <code> [--matches <from>-<to>]
         [--show <n>] [--json <file>] [--backup <file>]
  --event          the event's code in v6 (and in the legacy app, unless --legacy-event)
  --v6-only        an event scouted on v6 alone, against TBA's results or v6's schedule
  --config         the season's configuration folder (default config/, the active season)
  --matches        only these qualification matches, such as 1-40
  --performances, --events   the legacy app's mongoexport, instead of V5_MONGODB_URI
  --backup         a v6 backup file, instead of MONGODB_URI`;

const read = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    fail(`Could not read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
};

function parseMatches(text: string | undefined): ParallelInputs["matches"] {
  if (text === undefined) return undefined;
  const m = /^(\d+)-(\d+)$/.exec(text);
  if (!m || Number(m[1]) > Number(m[2]))
    fail(`--matches takes a range of qualification matches, such as 1-40, not "${text}".`);
  return { from: Number(m[1]), to: Number(m[2]) };
}

/** v6's documents for the event: what both modes read. */
type V6Data = ParallelInputs["v6"] & { schedule: Schedule | null };

/** The event's documents from a backup file. */
function fromBackup(file: string, code: string): V6Data {
  let collections: Record<string, unknown[]>;
  try {
    collections = decodeBackup(readFileSync(file)).collections as Record<string, unknown[]>;
  } catch (error) {
    fail(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const all = <T>(kind: keyof typeof COLLECTIONS) => (collections[COLLECTIONS[kind]] ?? []) as T[];
  const events = all<SpotEvent>("event");
  const event = events.find((e) => e.code === code);
  if (!event) fail(`The backup has no event ${code}. Its events: ${codesOf(events)}`);
  const tba = all<TbaData>("tba-data").find((t) => t._id === event._id) ?? null;
  const schedule = all<Schedule>("schedule").find((t) => t._id === event._id) ?? null;
  return {
    event,
    performances: all<TeamMatchPerformance>("team-match-performance"),
    deleted: all<DeletedPerformance>("deleted-performance"),
    assignments: all<Assignment>("assignment"),
    tba,
    schedule,
  };
}

const codesOf = (events: { code: string }[]) => events.map((e) => e.code).join(", ") || "none";

const robot = (r: RobotMatch) => `Qual ${r.matchNumber} ${r.team}`;
const held = (r: HeldRobot) => `${robot(r)} (scouter ${r.scouterIds.join(", ")})`;

function list(title: string, items: string[], show: number, note = "") {
  console.log(`  ${title.padEnd(34)} ${String(items.length).padStart(4)}${note}`);
  for (const item of items.slice(0, show)) console.log(`      ${item}`);
  if (show > 0 && items.length > show) console.log(`      … and ${items.length - show} more`);
}

function print(r: ParallelReport, show: number) {
  const range = r.matches
    ? `qualification matches ${r.matches.from}–${r.matches.to}`
    : "every qualification match";
  console.log(`\nParallel run: ${r.event.legacy} (legacy app) and ${r.event.v6} (v6), ${range}`);
  console.log(
    `  legacy app: ${r.legacy.records} records, for ${r.legacy.robots} robots in matches` +
      (r.legacy.blank ? `, and ${r.legacy.blank} with no match or robot, left out` : ""),
  );
  console.log(
    `  v6:         ${r.v6.records} records, for ${r.v6.robots} robots in matches` +
      (r.v6.playoffs ? `; ${r.v6.playoffs} playoff records not compared` : "") +
      (r.v6.suffixed ? `; ${r.v6.suffixed} robots such as 1741B left out of the values` : ""),
  );

  console.log("\nRobots in matches");
  console.log(`  ${"in both".padEnd(34)} ${String(r.both.length).padStart(4)}`);
  list("missing in v6", r.missingInV6.map(robot), show, r.missingInV6.length ? "  lost" : "");
  list("deleted in v6 by an admin", r.deletedInV6.map(robot), show);
  list(
    "missing in the legacy app",
    r.missingInLegacy.map(robot),
    show,
    r.missingInLegacy.length ? "  the legacy app's loss" : "",
  );
  list(
    "finished on v6, no record arrived",
    r.finishedWithoutRecord.map(held),
    show,
    r.finishedWithoutRecord.length ? "  lost" : "",
  );
  list("still held, no record yet", r.stillHeld.map(held), show);

  const differing = r.both.filter((p) => p.differences.length > 0);
  console.log(
    `\nActions: ${r.both.length - differing.length} of ${r.both.length} records in both agree button by button.`,
  );
  const furthest = [...differing].sort(
    (a, b) => Math.abs(b.legacyActions - b.v6Actions) - Math.abs(a.legacyActions - a.v6Actions),
  );
  for (const p of furthest.slice(0, show))
    console.log(
      `      ${robot(p)}: ${p.legacyActions} legacy, ${p.v6Actions} v6 (` +
        p.differences.map((d) => `${d.id} ${d.legacy}/${d.v6}`).join(", ") +
        ")",
    );

  const moved = r.values.filter((v) => v.equal < v.teams);
  console.log(
    `\nAnalysis: ${r.values.length - moved.length} of ${r.values.length} team values are the same for every team.`,
  );
  for (const v of [...moved].sort((a, b) => b.meanDifference - a.meanDifference).slice(0, show))
    console.log(
      `      ${v.path}: ${v.equal} of ${v.teams} teams the same, mean difference ` +
        `${round(v.meanDifference)}; furthest ${v.largest!.team}, ${round(v.largest!.legacy)} legacy, ` +
        `${round(v.largest!.v6)} v6`,
    );

  // A robot can be lost both ways: missing in v6, and finished by a v6 scouter.
  const lost = new Set([...r.missingInV6, ...r.finishedWithoutRecord].map(robot)).size;
  console.log(
    r.lostData
      ? `\n✗ v6 lost data: ${lost} ${lost === 1 ? "robot" : "robots"} in a match, marked "lost" above.`
      : "\n✓ v6 lost no data.",
  );
}

const round = (n: number) => String(Math.round(n * 100) / 100);

const SOURCES: Record<V6AloneReport["reference"]["source"], string> = {
  tba: "TBA's results",
  "manual-schedule": "the matches an admin typed",
  "tba-schedule": "TBA's schedule",
  none: "nothing",
};

function printV6Alone(r: V6AloneReport, show: number) {
  const { source, matches, through } = r.reference;
  const range = r.range ? `, qualification matches ${r.range.from}–${r.range.to}` : "";
  console.log(`\nEvent ${r.event}, scouted on v6 alone${range}`);
  if (source === "none") {
    console.log(
      "  TBA has no results for it, and v6's schedule has no current match: nothing to check against.",
    );
    return;
  }
  console.log(
    `  checked against ${SOURCES[source]}: ${matches} qualification matches` +
      (through === null ? "" : `, through Qual ${through}, the match v6 is on`),
  );
  console.log(
    `\n  ${"robots that should have a record".padEnd(34)} ${String(r.expected).padStart(4)}`,
  );
  console.log(`  ${"with a record".padEnd(34)} ${String(r.recorded).padStart(4)}`);
  const lost = (n: number) => (n ? "  lost" : "");
  list(
    "finished on v6, no record arrived",
    r.finishedWithoutRecord.map(held),
    show,
    lost(r.finishedWithoutRecord.length),
  );
  list("still held, no record", r.stillHeld.map(held), show, lost(r.stillHeld.length));
  list(
    "nobody scouted it",
    r.notScouted.map(robot),
    show,
    r.notScouted.length ? "  not staffed" : "",
  );
  list("deleted by an admin", r.deleted.map(robot), show);
  list("records for a team not playing", r.notInReference.map(robot), show);

  const n = r.finishedWithoutRecord.length + r.stillHeld.length;
  console.log(
    r.lostData
      ? `\n✗ v6 lost data: ${n} ${n === 1 ? "robot" : "robots"} in a match, marked "lost" above.`
      : "\n✓ v6 lost no data.",
  );
}

/** v6's documents for the event, from its database or a backup file. */
async function readV6(
  client: Awaited<ReturnType<typeof connect>> | null,
  backupFile: string | undefined,
  code: string,
): Promise<V6Data> {
  if (!client) {
    console.log(`reading the backup ${backupFile}`);
    return fromBackup(backupFile!, code);
  }
  console.log(`reading v6's database ${place(client)}`);
  const db = client.db();
  const event = await findEventByCode(db, code);
  if (!event) {
    const events = await db.collection<SpotEvent>(COLLECTIONS.event).find({}).toArray();
    fail(`v6 has no event ${code}. Its events: ${codesOf(events)}`);
  }
  const byEvent = { eventId: event._id };
  const schedule = await getSchedule(db, event._id);
  return {
    event,
    performances: await performanceCollection(db).find(byEvent).toArray(),
    deleted: await deletedCollection(db).find(byEvent).toArray(),
    assignments: await assignmentCollection(db).find(byEvent).toArray(),
    tba: await getTbaData(db, event._id),
    schedule,
  };
}

function writeJson(report: unknown) {
  const json = flag("json");
  if (!json) return;
  writeFileSync(json, JSON.stringify(report, null, 2) + "\n");
  console.log(`wrote ${json}: it names scouters by student ID, so keep it out of the repository.`);
}

/** --v6-only: no legacy data, no configuration. */
async function v6Alone(code: string, show: number) {
  const backupFile = flag("backup");
  const v6Uri = backupFile ? undefined : process.env.MONGODB_URI;
  if (!backupFile && !v6Uri)
    fail("Set MONGODB_URI to v6's database, or give a backup file.\n" + USAGE);
  const client = v6Uri ? await connect(v6Uri, "MONGODB_URI") : null;
  try {
    const report = checkV6Alone({
      ...(await readV6(client, backupFile, code)),
      matches: parseMatches(flag("matches")),
    });
    printV6Alone(report, show);
    writeJson(report);
    process.exitCode = report.lostData ? 1 : 0;
  } finally {
    await client?.close();
  }
}

async function main() {
  const code = flag("event");
  if (!code) fail(USAGE);
  const show = Number(flag("show") ?? 10);
  if (argv.includes("--v6-only")) return v6Alone(code, show);
  const legacyCode = flag("legacy-event") ?? code;
  const folder = flag("config") ?? "config";
  const matches = parseMatches(flag("matches"));
  const performancesFile = flag("performances");
  const eventsFile = flag("events");
  const backupFile = flag("backup");
  if (Boolean(performancesFile) !== Boolean(eventsFile))
    fail("--performances and --events go together: both files of the legacy app's mongoexport.");

  const matchScouting = read(join(folder, "match-scouting.json")) as MatchScoutingConfig;
  const pipeline = read(join(folder, "analysis-pipeline.json")) as AnalysisPipelineConfig;
  assertValid("match-scouting", matchScouting);
  assertValid("analysis-pipeline", pipeline);

  // ---- both sources answer, before any work
  const legacyUri = performancesFile ? undefined : process.env.V5_MONGODB_URI;
  const v6Uri = backupFile ? undefined : process.env.MONGODB_URI;
  if (!performancesFile && !legacyUri)
    fail(
      "Set V5_MONGODB_URI to the legacy app's database, or give its mongoexport files.\n" + USAGE,
    );
  if (!backupFile && !v6Uri)
    fail("Set MONGODB_URI to v6's database, or give a backup file.\n" + USAGE);
  if (legacyUri && v6Uri && placeOf(legacyUri) !== null && placeOf(legacyUri) === placeOf(v6Uri))
    fail(
      "V5_MONGODB_URI and MONGODB_URI name the same database. The two apps' collections have the " +
        "same names, so a parallel run needs a database for each.",
    );
  const legacyClient = legacyUri ? await connect(legacyUri, "V5_MONGODB_URI") : null;
  const v6Client = v6Uri ? await connect(v6Uri, "MONGODB_URI") : null;

  try {
    // ---- the legacy app's records
    let legacy: { performances: V5Performance[]; events: V5Event[] };
    if (legacyClient) {
      console.log(`reading the legacy app's database ${place(legacyClient)}`);
      legacy = await readV5Database(legacyClient.db());
    } else {
      legacy = {
        performances: read(performancesFile!) as V5Performance[],
        events: read(eventsFile!) as V5Event[],
      };
    }
    if (!legacy.events.some((e) => e.code === legacyCode))
      fail(`The legacy app has no event ${legacyCode}. Its events: ${codesOf(legacy.events)}`);

    // ---- v6's
    const v6 = await readV6(v6Client, backupFile, code);

    const report = compareParallel({
      matchScouting,
      pipeline,
      legacy: { ...legacy, eventCode: legacyCode },
      v6,
      matches,
    });
    print(report, show);
    writeJson(report);
    process.exitCode = report.lostData ? 1 : 0;
  } finally {
    await legacyClient?.close();
    await v6Client?.close();
  }
}

void main();
