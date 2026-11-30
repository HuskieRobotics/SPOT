/**
 * The settings page and first run (#413; ST-1, ST-8, R-32, SEC-4, TR-10). Secrets stay in the
 * environment (decided 2026-11-29): the page says whether each is set and whether the database and
 * TBA answer, and a server with no database says so on every page instead of failing.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import packageJson from "../../package.json";
import * as adminEvents from "@/app/api/admin/events/route";
import * as adminSettings from "@/app/api/admin/settings/route";
import * as analysisEvents from "@/app/api/analysis/events/route";
import * as health from "@/app/api/health/route";
import * as status from "@/app/api/admin/status/route";
import { DatabaseUnavailable, refusalResponse } from "@/lib/refusal";
import { noticeFor } from "@/lib/server-notice";
import {
  checkDatabase,
  checkTba,
  databaseHint,
  redact,
  seasonChecks,
  secretsSet,
  SCHEMA_HINT,
  SET_A_SECRET,
  type ServerStatus,
} from "@/server/status";
import { startMongo, type TestMongo } from "../support/mongo";

const store = globalThis as typeof globalThis & {
  __spotMongo?: { client: { close(): Promise<void> }; warnings: string[] };
};
const saved = { ...process.env };

/** Forget the process's connection, so the next request connects with `uri` (or none). */
async function connectTo(uri: string | undefined) {
  await store.__spotMongo?.client.close().catch(() => undefined);
  delete store.__spotMongo;
  if (uri === undefined) delete process.env.MONGODB_URI;
  else process.env.MONGODB_URI = uri;
}

const REFUSED = "mongodb://127.0.0.1:9/spot?serverSelectionTimeoutMS=200";

let mongo: TestMongo;
beforeAll(async () => {
  mongo = await startMongo("spot-settings-test");
}, 180_000);
afterAll(async () => {
  await connectTo(undefined);
  process.env = saved;
  await mongo?.stop();
});

// --------------------------------------------------------------------- ST-1: first run

describe("ST-1, #413: a server with no database says so, never failing with an error", () => {
  const routes = {
    "/api/analysis/events": () => analysisEvents.GET(),
    "/api/admin/events": () => adminEvents.GET(),
    "/api/admin/settings": () => adminSettings.GET(),
  };

  it("with no MONGODB_URI, every route answers 503 saying it is not set", async () => {
    await connectTo(undefined);
    for (const [path, call] of Object.entries(routes)) {
      const r = await call();
      expect(r.status, path).toBe(503);
      expect(await r.json(), path).toMatchObject({
        error: "database-not-set",
        message: expect.stringMatching(/MONGODB_URI is not set.*Settings page says how/),
      });
    }
  });

  it("with a database that does not answer, or a string the driver can't read, 503 saying so", async () => {
    for (const uri of [REFUSED, "not a connection string"]) {
      await connectTo(uri);
      for (const [path, call] of Object.entries(routes)) {
        const r = await call();
        expect(r.status, `${uri} ${path}`).toBe(503);
        const body = await r.json();
        expect(body).toEqual({
          error: "database-unreachable",
          message:
            "This server can't reach its database right now. An admin's Settings page says why.",
        });
      }
    }
  });

  it("every route that opens the database answers a failure with refusalResponse", () => {
    const api = join(process.cwd(), "src", "app", "api");
    const files = readdirSync(api, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith("route.ts"))
      .map((f) => [f, readFileSync(join(api, f), "utf8")] as const)
      .filter(([, text]) => /getDb\(\)|getRuntime\(\)/.test(text));
    expect(files.length).toBeGreaterThan(15);
    for (const [file, text] of files) expect(text, file).toMatch(/refusalResponse\(error\)/);
  });

  it("a database lost after connecting is the same 503, not a server error", async () => {
    const lost = Object.assign(new Error("connection <monitor> to 10.0.0.1:27017 closed"), {
      name: "MongoNetworkError",
    });
    const r = refusalResponse(lost);
    expect(r.status).toBe(503);
    expect(await r.json()).toMatchObject({ error: "database-unreachable" });
    expect(refusalResponse(new Error("a bug")).status).toBe(500);
    expect(new DatabaseUnavailable("not-set", "x").status).toBe(503);
  });

  it("the health check says which, and what to do, for the notice every page shows", async () => {
    await connectTo(undefined);
    let r = await health.GET();
    let body = await r.json();
    expect(r.status).toBe(503);
    expect(body).toMatchObject({ status: "unavailable", database: "not set", hint: SET_A_SECRET });
    expect(noticeFor(body)).toMatchObject({
      title: "SPOT has no database yet",
      text: expect.stringMatching(/MONGODB_URI is not set/),
      link: "An admin's Settings page says how.",
    });

    await connectTo(REFUSED);
    r = await health.GET();
    body = await r.json();
    expect(body).toMatchObject({
      database: "unreachable",
      hint: expect.stringMatching(/Network Access/),
    });
    expect(noticeFor(body)).toMatchObject({ title: "SPOT can't reach its database" });

    await connectTo(mongo.uri);
    r = await health.GET();
    expect(r.status).toBe(200);
    expect(noticeFor(await r.json())).toBeNull();
  });

  it("no notice without an answer: offline, or not SPOT's health check", () => {
    expect(noticeFor(null)).toBeNull();
    expect(noticeFor({})).toBeNull();
    expect(noticeFor({ status: "ok", database: "ok" })).toBeNull();
  });
});

// --------------------------------------------------------------------- ST-8: what answers

describe("ST-8, SEC-4, #413: the settings page says what is set and what answers", () => {
  it("S-2: each secret is set or not set; the answer never holds a value", () => {
    const env = { MONGODB_URI: "mongodb://u:p@h/spot", TBA_API_KEY: "" };
    expect(secretsSet(env)).toEqual([
      { name: "MONGODB_URI", set: true },
      { name: "SPOT_ADMIN_PASSWORD", set: false },
      { name: "TBA_API_KEY", set: false },
    ]);
  });

  it("an error that quotes a secret, or MONGODB_URI's password, has it removed", () => {
    const env = {
      MONGODB_URI: "mongodb+srv://scout:p%40ssw0rd!@cluster0.ab1cd.mongodb.net/spot",
      SPOT_ADMIN_PASSWORD: "correct horse battery",
      TBA_API_KEY: "tba-key-1234567890",
    };
    const text = redact(
      "failed for p%40ssw0rd! (p@ssw0rd!) with tba-key-1234567890 and correct horse battery",
      env,
    );
    expect(text).toBe("failed for ••• (•••) with ••• and •••");
    expect(redact(env.MONGODB_URI!, env)).not.toContain("ssw0rd");
  });

  it("each database error says what to fix, as deploy/aws/README.md's table does", () => {
    expect(databaseHint("querySrv ENOTFOUND _mongodb._tcp.cluster.mongodb.net")).toMatch(
      /address in MONGODB_URI doesn't exist/,
    );
    expect(databaseHint("bad auth : authentication failed")).toMatch(/user name or password/);
    expect(databaseHint("The database did not answer within 3 s.")).toMatch(/Network Access/);
    expect(
      databaseHint(
        "error:0A000438:SSL routines:ssl3_read_bytes:tlsv1 alert internal error:ssl/record/rec_layer_s3.c:923:SSL alert number 80",
      ),
    ).toMatch(/Network Access list doesn't have the IP address/);
    expect(databaseHint("user is not allowed to do action [createCollection]")).toMatch(
      /readWrite/,
    );
    expect(
      databaseHint('Invalid scheme, expected connection string to start with "mongodb://"'),
    ).toMatch(/not a connection string/);
  });

  it('the database: not set, refused, answering, or answering as "test"', async () => {
    await connectTo(undefined);
    expect(await checkDatabase()).toMatchObject({ state: "not set", hint: SET_A_SECRET });

    await connectTo(REFUSED);
    expect(await checkDatabase()).toMatchObject({ state: "problem", hint: expect.any(String) });

    await connectTo(mongo.uri);
    expect(await checkDatabase()).toEqual({
      state: "ok",
      name: "spot-settings-test",
      detail: 'The database answers. SPOT keeps its data in "spot-settings-test".',
    });

    // Atlas's string names no database; the driver then uses "test" (deploy/aws/README.md, step 4).
    await connectTo(mongo.uri.replace(/\/spot-settings-test$/, "/"));
    expect(await checkDatabase()).toMatchObject({
      state: "warning",
      name: "test",
      hint: expect.stringMatching(/mongodb\.net\/spot/),
    });
  });

  it("#414: a database whose schema SPOT could not update is a warning, saying to give dbAdmin", async () => {
    await connectTo(mongo.uri);
    expect((await checkDatabase()).state).toBe("ok"); // connects
    store.__spotMongo!.warnings.push(
      'Could not update the validator of "teamMatchPerformances" (not authorized). Give the database user the dbAdmin role so schema changes reach the database.',
    );
    expect(await checkDatabase()).toMatchObject({
      state: "warning",
      detail: expect.stringMatching(/could not bring its schema up to date/),
      hint: SCHEMA_HINT,
    });
    const r = await health.GET();
    expect(r.status).toBe(200); // it answers: the deploy recipes go on
  });

  it("TBA: not set, accepted (with its season), refused, or out of reach", async () => {
    const answering = (status: number, body: unknown = {}) =>
      (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await checkTba(undefined)).toMatchObject({ state: "not set", hint: SET_A_SECRET });
    expect(await checkTba("key", answering(200, { current_season: 2026 }))).toEqual({
      state: "ok",
      detail: "TBA accepts the key. Its current season is 2026.",
    });
    expect(await checkTba("key", answering(401))).toMatchObject({
      state: "problem",
      detail: "TBA refused the key.",
    });
    const offline = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await checkTba("key", offline)).toMatchObject({
      state: "problem",
      detail: "The server could not reach The Blue Alliance.",
    });
  });

  it("TR-10: config:check's findings for each season, the active one first, checked once", () => {
    const seasons = seasonChecks();
    expect(seasons[0]).toMatchObject({ name: "active", folder: "config", errors: 0 });
    expect(seasons.map((s) => s.folder)).toContain("config/seasons/2025");
    for (const s of seasons) expect(s.findings).toHaveLength(s.errors + s.warnings);
    expect(seasonChecks()[0]).toBe(seasons[0]); // nothing changed: not checked again
  });

  it("the route answers with all of it, and with no secret's value", async () => {
    await connectTo(mongo.uri);
    process.env.SPOT_ADMIN_PASSWORD = "correct horse battery";
    process.env.TBA_API_KEY = "tba-key-1234567890";
    process.env.TBA_API_URL = "http://127.0.0.1:9/api/v3"; // nothing answers: TBA is out of reach
    const r = await status.GET();
    expect(r.headers.get("cache-control")).toBe("no-store");
    const text = await r.text();
    for (const secret of [mongo.uri, "correct horse battery", "tba-key-1234567890"])
      expect(text).not.toContain(secret);
    const body = JSON.parse(text) as ServerStatus;
    expect(body).toMatchObject({
      version: packageJson.version,
      build: null,
      secrets: [
        { name: "MONGODB_URI", set: true },
        { name: "SPOT_ADMIN_PASSWORD", set: true },
        { name: "TBA_API_KEY", set: true },
      ],
      database: { state: "ok" },
      tba: { state: "problem" },
    });
    expect(body.seasons[0].name).toBe("active");
  }, 20_000);
});
