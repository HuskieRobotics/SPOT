/**
 * The server the browser tests run against (`playwright.config.ts`): a throwaway in-memory
 * MongoDB, seeded with one active event and a two-match typed schedule, then `next start` on it.
 * Plain Node, no Docker (CLAUDE.md). Expects `npm run build` to have run.
 *
 * TBA is answered from the recorded events in tools/oracle/fixtures/tba (T-9): matches, COPRs and
 * teams, and `/status` for the settings page. The playoffs come from TBA's 2026mnwi schedule and the qualifications from the typed one
 * (AD-8). Nothing reaches thebluealliance.com.
 *
 * It also holds the oracle's 2025ilch and 2026mnwi events, migrated from their v5 exports, for the
 * analysis dashboard.
 *
 * With `E2E_GUIDE=1`, the same seed on ports of its own, for the Usage Guide's screenshots (#445),
 * with the active event labelled "practice".
 *
 * The seed is test data, not a secret: tests/e2e names the same join code and TBA key.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { MongoClient, type Db } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import { ensureCollections } from "../../src/db/collections";
import type { MatchScoutingConfig } from "../../src/config/types";
import { createEvent, eventCollection } from "../../src/db/events";
import { performanceCollection } from "../../src/db/performances";
import { migrate } from "../../src/migrate/v5-to-v6";
import { updateSchedule } from "../../src/db/schedules";
import { scheduleFromTba, type TbaMatch } from "../../src/schedule/tba";
import { addScouter } from "../../src/db/scouters";
import { updateSettings } from "../../src/db/settings";
import {
  E2E_DEMO_MONGO_PORT,
  E2E_DEMO_PORT,
  E2E_GUIDE_MONGO_PORT,
  E2E_GUIDE_PORT,
  E2E_JOIN_CODE,
  E2E_MONGO_PORT,
  E2E_MONGO_URI,
  E2E_ROSTER,
  E2E_TBA_KEY,
} from "./fixtures";

/** TBA's read API for the recorded events in `tools/oracle/fixtures/tba/` (T-9). */
async function recordedTba(): Promise<string> {
  const recorded = join(process.cwd(), "tools", "oracle", "fixtures", "tba");
  // `/event/<key>/matches`, `/coprs` and `/teams/simple` (whose recording is the full team list).
  const files: Record<string, string> = {
    matches: "matches",
    coprs: "coprs",
    "teams/simple": "teams",
  };
  const server = createServer((request, response) => {
    const answer = (status: number, body: string | Buffer = "{}") =>
      response.writeHead(status, { "content-type": "application/json" }).end(body);
    if (request.headers["x-tba-auth-key"] !== E2E_TBA_KEY) return answer(401);
    // `/status`, which the settings page asks to check the key (ST-8, #413): only the part it reads.
    if (request.url === "/api/v3/status")
      return answer(200, JSON.stringify({ current_season: 2026 }));
    const m = /^\/api\/v3\/event\/(\w+)\/(matches|coprs|teams\/simple)$/.exec(request.url ?? "");
    const file = m && join(recorded, m[1], `${files[m[2]]}.json`);
    if (!file || !existsSync(file)) return answer(404);
    answer(200, readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v3`;
}

const read = (...path: string[]) => JSON.parse(readFileSync(join(process.cwd(), ...path), "utf8"));

/**
 * The oracle's real events (#383, #392), migrated from their v5 exports the way an upgrade will be
 * (docs/spec/21 §3), as two more events beside the active one: data for the analysis dashboard.
 * Neither is active, so no scouting test writes to them.
 */
async function seedOracleEvents(db: Db) {
  const sets = [
    { dump: "2025Reefscape", config: ["config", "seasons", "2025"], code: "2025ilch_official" },
    { dump: "2026Rebuilt", config: ["config"], code: "2026mnwi_official" },
  ];
  for (const set of sets) {
    const migrated = migrate(
      {
        performances: read(
          "tools",
          "oracle",
          "fixtures",
          "db",
          `${set.dump}.teamMatchPerformances.json`,
        ),
        events: read("tools", "oracle", "fixtures", "db", `${set.dump}.events.json`),
      },
      { config: read(...set.config, "match-scouting.json") as MatchScoutingConfig, now: 0 },
    );
    const event = migrated.events.find((e) => e.code === set.code)!;
    await eventCollection(db).insertOne(event);
    await performanceCollection(db).insertMany(
      migrated.performances.filter((p) => p.eventId === event._id),
    );
    // The schedule an admin would have read from TBA, for Simulate Match (#389).
    const matches = read("tools", "oracle", "fixtures", "tba", event.tbaKey, "matches.json");
    await updateSchedule(db, event._id, {
      tba: { matches: scheduleFromTba(matches as TbaMatch[]), fetchedAt: 0 },
    });
  }
}

async function main(guide = false) {
  const mongoPort = guide ? E2E_GUIDE_MONGO_PORT : E2E_MONGO_PORT;
  const mongo = await MongoMemoryServer.create({ instance: { port: mongoPort } });
  const uri = guide ? `mongodb://127.0.0.1:${mongoPort}/spot-guide` : E2E_MONGO_URI;
  const tba = await recordedTba();
  const client = await MongoClient.connect(uri);
  const db = client.db();
  await ensureCollections(db);
  const event = await createEvent(db, {
    tbaKey: "2026mnwi",
    label: guide ? "practice" : "e2e",
    joinCode: E2E_JOIN_CODE,
  });
  await updateSchedule(db, event._id, {
    manual: [1, 2].map((n) => ({
      level: "qual" as const,
      number: n,
      key: `2026mnwi_qm${n}`,
      red: [`${n}01`, `${n}02`, `${n}03`],
      blue: [`${n}04`, `${n}05`, `${n}06`],
    })),
  });
  await updateSettings(db, { activeEventId: event._id });
  for (const [id, name] of E2E_ROSTER) await addScouter(db, { id, name });
  await seedOracleEvents(db);
  await client.close();

  // E2E_NEXT=dev runs the same tests against `next dev` (ADR 0001's time-box asked for both).
  const next = spawn(
    "npx",
    ["next", process.env.E2E_NEXT === "dev" ? "dev" : "start"].concat(
      guide ? ["--port", String(E2E_GUIDE_PORT)] : [],
    ),
    {
      stdio: "inherit",
      env: { ...process.env, MONGODB_URI: uri, TBA_API_KEY: E2E_TBA_KEY, TBA_API_URL: tba },
    },
  );
  const stop = async () => {
    next.kill("SIGTERM");
    await mongo.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  next.on("exit", async (code) => {
    await mongo.stop();
    process.exit(code ?? 0);
  });
}

/**
 * With `E2E_DEMO=1`, the demo server instead (#374, DM-MODE-1): an empty in-memory MongoDB, which
 * the demo seeds as it starts, and `next start` with `SPOT_DEMO=true`. No TBA key: the demo's event
 * is generated, and SPOT never asks TBA about it.
 */
async function demo() {
  const mongo = await MongoMemoryServer.create({ instance: { port: E2E_DEMO_MONGO_PORT } });
  const uri = `mongodb://127.0.0.1:${E2E_DEMO_MONGO_PORT}/spot-demo`;
  const next = spawn("npx", ["next", "start", "--port", String(E2E_DEMO_PORT)], {
    stdio: "inherit",
    env: { ...process.env, MONGODB_URI: uri, SPOT_DEMO: "true", TBA_API_KEY: "" },
  });
  const stop = async () => {
    next.kill("SIGTERM");
    await mongo.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  next.on("exit", async (code) => {
    await mongo.stop();
    process.exit(code ?? 0);
  });
}

(process.env.E2E_DEMO === "1" ? demo() : main(process.env.E2E_GUIDE === "1")).catch((error) => {
  console.error(error);
  process.exit(1);
});
