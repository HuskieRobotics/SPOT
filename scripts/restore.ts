#!/usr/bin/env tsx
/**
 * Restore a backup into an empty database (#449, ST-15; deploy/README.md, "Backups").
 *
 *   npm run restore -- <backup file> [--write]
 *
 * The file is one `npm run backup`, the timer on EC2 or the settings page made, gzipped or not.
 * It writes into the database at MONGODB_URI, from the terminal's environment, never .env.local,
 * as `npm run migrate` does, and only if that database is empty: name a new one. Without
 * --write it is a dry run, saying what it would write, and checking every document first.
 */
import { readFileSync } from "node:fs";
import { decodeBackup, restoreBackup } from "../src/backup/backup";
import { connect, fail, place } from "./database";

const USAGE = `usage: npm run restore -- <backup file> [--write]
  restores the backup into the empty database at MONGODB_URI
  --write  writes it (without it, a dry run)`;

async function main() {
  const argv = process.argv.slice(2);
  const file = argv.find((a) => !a.startsWith("--"));
  if (!file) fail(USAGE);
  const uri = process.env.MONGODB_URI;
  if (!uri) fail("It writes into the database at MONGODB_URI: set it in the environment first.");

  let backup;
  try {
    backup = decodeBackup(readFileSync(file));
  } catch (error) {
    fail(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  console.log(`backup of ${backup.database}, taken ${backup.createdAt} by SPOT ${backup.spot}`);

  const write = argv.includes("--write");
  const client = await connect(uri, "MONGODB_URI");
  try {
    console.log(`${write ? "restoring into" : "dry run against"} ${place(client)}`);
    const result = await restoreBackup(client.db(), backup, { dryRun: !write });
    if (!result.ok) {
      if (result.reason === "invalid")
        for (const i of result.invalid.slice(0, 20))
          console.error(`  ${i.collection} ${i.id}: ${i.problem}`);
      fail(result.message);
    }
    for (const [name, n] of Object.entries(result.counts))
      console.log(`  ${name}: ${write ? "wrote" : "would write"} ${n}`);
    if (!write) console.log("nothing was written: add --write to restore it");
  } finally {
    await client.close();
  }
}

void main();
