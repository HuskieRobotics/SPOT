#!/usr/bin/env tsx
/**
 * The v5 → v6 data migration (docs/spec/21 §3; #416 writes it into MongoDB). One season at a
 * time, with that season's match-scouting configuration.
 *
 *   npm run migrate -- --config <match-scouting.json> <where from> [--out <dir>] [--write]
 *
 * Where from, one of:
 *   --from-database                    v5's database, at V5_MONGODB_URI
 *   --performances <file> --events <file>   a mongoexport of it
 *
 * Left out, and listed in the report (all of it stays in v5's database):
 *   records with no match or no team (a phone submitted before choosing them)
 *   records whose event v5's events don't have (v6 keeps every record under its event)
 *   --season <year>          events whose code starts with another year, and records submitted
 *                            in another year: v5's databases gathered training on old games and
 *                            tests for the next
 *   --skip-event <code>      once per event: a test event, or a misspelled one
 *   --event <code>           once per event to migrate: every other event is skipped
 *
 * What it does:
 *   always       migrates, validates every document, and prints the report
 *   --out <dir>  also writes the documents and report.json as files, to inspect
 *   MONGODB_URI  set: a dry run against v6's database, saying what would be written
 *   --write      writes into v6's database at MONGODB_URI; run again, it writes nothing twice
 *
 * The database addresses come from the environment, never the command line, where the shell
 * would keep their passwords. Both databases must answer before it reads anything: if one
 * doesn't, it says what to fix, as the settings page does, and exits 2. Exit 1 if a document is
 * invalid (then nothing is written), or if a v5 record is not accounted for.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MongoClient } from "mongodb";
import type { MatchScoutingConfig } from "../src/config/types";
import { assertValid } from "../src/config/validate";
import { validateDocument, type DocumentKind } from "../src/data/validate";
import { ensureCollections } from "../src/db/collections";
import {
  migrate,
  type BlankRecord,
  type V5Event,
  type V5Performance,
} from "../src/migrate/v5-to-v6";
import { readV5Database, writeMigration, type WriteReport } from "../src/migrate/write";
import { databaseHint, redact } from "../src/server/status";

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const has = (name: string) => argv.includes(`--${name}`);
/** Every value of a flag given more than once. */
const all = (name: string) => argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []));

const USAGE = `usage: npm run migrate -- --config <match-scouting.json>
         (--from-database | --performances <file> --events <file>)
         [--season <year>] [--event <code> ...] [--skip-event <code> ...]
         [--out <dir>] [--write] [--tenant <id>] [--now <epoch ms>]
  --from-database  reads v5's database at V5_MONGODB_URI
  --write          writes into v6's database at MONGODB_URI (without it, a dry run)`;

function fail(message: string, code = 2): never {
  console.error(message);
  process.exit(code);
}

/** Where a client points, without its credentials: hosts and database. */
function place(client: MongoClient): string {
  const { srvHost, hosts, dbName } = client.options;
  const where = srvHost ?? hosts.map((h) => h.toString()).join(",");
  return `${where}/${dbName}`;
}

/** Where an address points, or null if the driver can't read it (`connect` then says so). */
function placeOf(uri: string): string | null {
  try {
    return place(new MongoClient(uri));
  } catch {
    return null;
  }
}

/** A client connected to `uri`, or a line on what to fix, as the settings page says it. */
async function connect(uri: string, name: "V5_MONGODB_URI" | "MONGODB_URI") {
  const whose = name === "MONGODB_URI" ? "v6's" : "v5's";
  let client: MongoClient | undefined;
  try {
    client = new MongoClient(uri);
    return await client.connect();
  } catch (error) {
    const detail = redact(error instanceof Error ? error.message : String(error), {
      MONGODB_URI: uri,
    });
    fail(
      `Could not reach ${whose} database${client ? ` ${place(client)}` : ""} (${name}): ` +
        `${detail}\n${databaseHint(detail).replaceAll("MONGODB_URI", name)}`,
    );
  }
}

function printWrite(r: WriteReport) {
  const verb = r.dryRun ? "would write" : "wrote";
  const line = (what: string, c: { written: number; present: number }, more = "") =>
    console.log(`  ${what}: ${verb} ${c.written}, already there ${c.present}${more}`);
  line("events", r.events);
  line(
    "scouters",
    r.scouters,
    r.scouters.merged.length ? `, merged into others by an admin ${r.scouters.merged.length}` : "",
  );
  const p = r.performances;
  line(
    "records",
    p,
    (p.deleted ? `, deleted by an admin ${p.deleted}` : "") +
      (p.withConflictingEvent ? `, left out with their event ${p.withConflictingEvent}` : "") +
      (p.nonceConflicts ? `, same nonce as a v6 record ${p.nonceConflicts}` : ""),
  );
  for (const c of r.events.conflicts)
    console.log(
      `  event ${c.code}: v6 already has it under another id (${c.v6Id}), so it and its records ` +
        `were left out. Rename or delete v6's event, then run again.`,
    );
  console.log(
    r.accountedFor
      ? "  every v5 record is accounted for"
      : "  NOT every v5 record is accounted for: check the counts above",
  );
}

/** Left-out records, one line per group: how many, their matches, when, and their actions. */
function printGroups(title: string, records: BlankRecord[], prefix = "") {
  if (!records.length) return;
  console.log(title);
  const day = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : "?");
  for (const [key, group] of Map.groupBy(records, (b) => b.event)) {
    const matches = group.map((b) => b.matchNumber);
    const times = group.map((b) => b.submittedAt).sort((a, b) => a - b);
    console.log(
      `  ${prefix}${key}: ${group.length} records, matches ${Math.min(...matches)}–` +
        `${Math.max(...matches)}, submitted ${day(times[0])} to ${day(times.at(-1)!)}, ` +
        `${group.reduce((n, b) => n + b.actions, 0)} actions`,
    );
  }
}

async function main() {
  const configFile = flag("config");
  const fromDatabase = has("from-database");
  const performancesFile = flag("performances");
  const eventsFile = flag("events");
  if (!configFile || (!fromDatabase && (!performancesFile || !eventsFile))) fail(USAGE);
  if (has("write") && !process.env.MONGODB_URI)
    fail("--write writes into the database at MONGODB_URI: set it in the environment first.");
  const seasonFlag = flag("season");
  if (seasonFlag !== undefined && !/^\d{4}$/.test(seasonFlag))
    fail("--season takes the season's year, as in --season 2025.");
  const season = seasonFlag === undefined ? undefined : Number(seasonFlag);

  const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
  const config = read(configFile) as MatchScoutingConfig;
  assertValid("match-scouting", config);

  // ---- both databases answer, before any work
  const v5Uri = process.env.V5_MONGODB_URI;
  const targetUri = process.env.MONGODB_URI;
  if (fromDatabase) {
    if (!v5Uri) fail("--from-database reads the database at V5_MONGODB_URI: set it first.");
    // v5 and v6 have collections with the same names: never migrate a database into itself.
    const v5Place = placeOf(v5Uri);
    if (targetUri && v5Place !== null && v5Place === placeOf(targetUri))
      fail(
        "V5_MONGODB_URI and MONGODB_URI name the same database. v6 needs its own: v5 and v6 " +
          "have collections with the same names.",
      );
  }
  const source = fromDatabase ? await connect(v5Uri!, "V5_MONGODB_URI") : null;
  const target = targetUri ? await connect(targetUri, "MONGODB_URI") : null;

  // ---- v5's records
  let v5: { performances: V5Performance[]; events: V5Event[] };
  if (source) {
    console.log(`reading v5's database ${place(source)}`);
    v5 = await readV5Database(source.db());
  } else {
    v5 = { performances: read(performancesFile!), events: read(eventsFile!) };
  }

  // A code that names no event would migrate the event meant to be skipped: refuse it.
  const codes = new Set(v5.events.map((e) => e.code));
  const only = all("event");
  for (const code of [...all("skip-event"), ...only])
    if (!code || !codes.has(code))
      fail(`There is no event ${code} in v5's data. Its events: ${[...codes].join(", ")}`);
  const skipEvents = [
    ...new Set([
      ...all("skip-event"),
      ...(only.length ? [...codes].filter((c) => !only.includes(c)) : []),
    ]),
  ];

  const result = migrate(v5, {
    skipEvents,
    season,
    config,
    tenantId: flag("tenant"),
    now: flag("now") ? Number(flag("now")) : undefined,
  });

  // ---- every document valid, or nothing is written
  const kinds: [DocumentKind, string, unknown[]][] = [
    ["team-match-performance", "teamMatchPerformances.json", result.performances],
    ["event", "events.json", result.events],
    ["scouter", "scouters.json", result.scouters],
  ];
  let invalid = 0;
  for (const [kind, , documents] of kinds)
    for (const document of documents) {
      const v = validateDocument(kind, document);
      if (v.ok) continue;
      invalid++;
      if (invalid <= 5) {
        console.error(`invalid ${kind} ${(document as { _id?: string })._id ?? "?"}:`);
        for (const issue of v.issues) console.error(`  ${issue.path}: ${issue.message}`);
      }
    }

  const outDir = flag("out");
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    for (const [, name, documents] of kinds)
      writeFileSync(join(outDir, name), JSON.stringify(documents, null, 2) + "\n");
    writeFileSync(join(outDir, "report.json"), JSON.stringify(result.report, null, 2) + "\n");
  }

  // ---- the report
  const r = result.report;
  console.log(
    `performances ${r.performances}  actions ${r.actions}  events ${r.events}  scouters ${r.scouters}`,
  );
  console.log(
    `superseded ${r.supersededPerformances}  from QR ${r.qrPerformances}  invalid ${invalid}`,
  );
  if (r.unknownActionIds.length)
    console.log(
      `unknown action ids (${r.unknownActionIds.length}): ` +
        r.unknownActionIds.map((u) => `${u.id}×${u.count}`).join(", "),
    );
  if (r.placementMismatches.length)
    console.log(
      `placement disagreements (${r.placementMismatches.length}): ` +
        r.placementMismatches
          .map((m) => `${m.id} id=${m.fromId} clock=${m.fromClock} ×${m.count}`)
          .join(", "),
    );
  if (r.shiftNumbering.actions)
    console.log(
      `shift numbers: ${r.shiftNumbering.disagree} of ${r.shiftNumbering.actions} actions in ` +
        `${r.shiftNumbering.performances.length} performances do not fit their clock slot (#326)`,
    );
  const { blank, withoutEvent, outsideSeason, skippedEvents } = r.leftOut;
  if (blank.length) {
    console.log(`left out, no match or no team (${blank.length}):`);
    for (const b of blank)
      console.log(
        `  ${b.id} ${b.event} match ${b.matchNumber} team ${b.team}, ${b.actions} actions, ` +
          new Date(b.submittedAt).toISOString(),
      );
  }
  // Grouped, as there can be many: by what eventNumber holds, or by event.
  printGroups(`left out, no event v5 has (${withoutEvent.length}):`, withoutEvent, "eventNumber ");
  printGroups(`left out, submitted outside ${season} (${outsideSeason.length}):`, outsideSeason);
  if ((withoutEvent.length || outsideSeason.length) && !outDir)
    console.log("  each is listed in report.json: add --out <dir>");
  for (const e of skippedEvents) console.log(`skipped event ${e.code} (${e.records} records)`);
  if (r.mergedScouters.length)
    console.log(
      `merged scouter spellings: ` +
        r.mergedScouters.map((m) => `${m.id} [${m.spellings.join(" | ")}]`).join(", "),
    );
  if (outDir) console.log(`wrote ${outDir}`);

  // ---- v6's database
  let exitCode = invalid ? 1 : 0;
  if (target && !invalid) {
    const write = has("write");
    console.log(`${write ? "writing into" : "dry run against"} v6's database ${place(target)}`);
    const db = target.db();
    if (write) await ensureCollections(db);
    const report = await writeMigration(db, result, { dryRun: !write });
    printWrite(report);
    if (!report.accountedFor) exitCode = 1;
    if (!write) console.log("nothing was written: add --write to write it");
  } else if (invalid) {
    console.error(
      `${invalid} invalid documents: nothing was compared with or written to v6's database. ` +
        "Fix them in v5's data, or skip their event (--skip-event, --event, --season), and run " +
        "it again.",
    );
  }
  await target?.close();
  await source?.close();
  process.exit(exitCode);
}

void main();
