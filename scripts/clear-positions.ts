#!/usr/bin/env tsx
/**
 * Removes the positions one scouter's device recorded wrongly at one event (AD-26, F-31, #434;
 * docs/spec/07). Only the heatmap reads positions: the actions, and every count, stay.
 *
 *   npm run positions:clear -- --event <code> --scouter <id> [--write]
 *
 * --scouter is the scouter's id as the edit page lists it. Without --write it is a dry run,
 * saying what it would remove. It changes v6's database at MONGODB_URI, read from the terminal's
 * environment, never .env.local, as `npm run migrate` does. Run again, it removes nothing more.
 *
 * It prints matches and teams, never the scouter's name, so its output can go on an issue.
 */
import { clearPositions } from "../src/edit/positions";
import { connect, fail, place } from "./database";

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

const USAGE = `usage: npm run positions:clear -- --event <code> --scouter <id> [--write]
  --write  changes v6's database at MONGODB_URI (without it, a dry run)`;

async function main() {
  const eventCode = flag("event");
  const scouterId = flag("scouter");
  if (!eventCode || !scouterId) fail(USAGE);
  const uri = process.env.MONGODB_URI;
  if (!uri) fail("It changes v6's database at MONGODB_URI: set it in the environment first.");

  const write = argv.includes("--write");
  const client = await connect(uri, "MONGODB_URI");
  try {
    console.log(`${write ? "changing" : "dry run against"} v6's database ${place(client)}`);
    const result = await clearPositions(client.db(), { eventCode, scouterId }, { dryRun: !write });
    if (!result.ok) fail(result.message);
    const { records, positions, scouterIds } = result.report;
    if (scouterIds.length > 1) console.log(`  with ${scouterIds.length - 1} ids merged into it`);
    for (const r of records)
      console.log(`  match ${r.matchNumber} team ${r.team}: ${r.positions} positions`);
    const verb = write ? "removed" : "would remove";
    console.log(`${eventCode}: ${verb} ${positions} positions from ${records.length} records`);
    if (!write && positions > 0) console.log("nothing was changed: add --write to remove them");
  } finally {
    await client.close();
  }
}

void main();
