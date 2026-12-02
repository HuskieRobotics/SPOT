#!/usr/bin/env tsx
/**
 * Back up SPOT's database into a folder (#449, ST-15; deploy/README.md, "Backups").
 *
 *   npm run backup -- <folder> [--rotate]
 *
 * Writes one file, `spot-backup-<time>.json.gz`, with every collection SPOT keeps. It reads the
 * database at MONGODB_URI, from the terminal's environment, never .env.local, as `npm run migrate`
 * does. `--rotate` then removes older backups from the folder, keeping every one from the last day
 * and the newest of each of the last 30: the timer on EC2 runs it so (deploy/aws/backup.sh).
 *
 * A backup holds scouters' names (SEC-8). Keep it out of the repository (`backups/` is ignored)
 * and out of shared folders.
 */
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { version } from "../package.json";
import { backupFileName, backupsToRemove, encodeBackup, readBackup } from "../src/backup/backup";
import { connect, fail, place } from "./database";

const USAGE = `usage: npm run backup -- <folder> [--rotate]
  backs up the database at MONGODB_URI into <folder>
  --rotate  then keeps the last day's backups and one a day for 30 days, removing the rest`;

async function main() {
  const argv = process.argv.slice(2);
  const folder = argv.find((a) => !a.startsWith("--"));
  if (!folder) fail(USAGE);
  const uri = process.env.MONGODB_URI;
  if (!uri) fail("It backs up the database at MONGODB_URI: set it in the environment first.");

  const client = await connect(uri, "MONGODB_URI");
  try {
    const now = new Date();
    const backup = await readBackup(client.db(), { now, spot: version });
    const bytes = encodeBackup(backup);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, backupFileName(now));
    // Written under another name first, so a backup that stops part-way is never taken for one.
    writeFileSync(`${file}.partial`, bytes);
    renameSync(`${file}.partial`, file);

    console.log(`backed up ${place(client)} to ${resolve(file)} (${size(bytes.length)})`);
    for (const [name, n] of Object.entries(backup.counts)) console.log(`  ${name}: ${n}`);

    if (argv.includes("--rotate")) {
      const removed = backupsToRemove(readdirSync(folder), now);
      for (const name of removed) rmSync(join(folder, name));
      if (removed.length > 0) console.log(`removed ${removed.length} older backups`);
    }
  } finally {
    await client.close();
  }
}

function size(bytes: number): string {
  return bytes < 1_000_000 ? `${Math.ceil(bytes / 1000)} kB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

void main();
