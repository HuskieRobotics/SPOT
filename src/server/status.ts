/**
 * What the server has and what answers it (#413; ST-1, ST-8, R-32, TR-10): for the settings page,
 * `/api/admin/status`, and the health check. Node only.
 *
 * Secrets stay in the environment (ADR 0003, decided for #413 on 2026-11-29): the page shows each
 * as set or not set, never its value (SEC-4), and says where to set it. Nothing here writes.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { version } from "../../package.json";
import { checkConfiguration } from "@/config/check";
import { CONFIG_FILES } from "@/config/check/report";
import { listSeasons, readSeason, versionOf } from "@/config/load";
import { databaseWarnings, getDb } from "@/db/client";
import { DatabaseUnavailable } from "@/lib/refusal";
import {
  SECRET_NAMES,
  SET_A_SECRET,
  type Check,
  type DatabaseCheck,
  type SeasonCheck,
  type ServerStatus,
} from "@/lib/server-status";
import { tbaGet, TbaError } from "@/tba/api";

export * from "@/lib/server-status";

/** The environment, or a stand-in for one. */
type Env = Readonly<Record<string, string | undefined>>;

/** What to do when SPOT could not update a collection's validator. */
export const SCHEMA_HINT =
  "In Atlas, Database Access, give SPOT's database user the dbAdmin role on its database (or the built-in Atlas admin role), then restart SPOT. Until then, what the new schema allows is refused, such as correcting a record's match or team.";

/** How long the database may take to answer a check. */
export const DATABASE_CHECK_MS = 3_000;

export function secretsSet(env: Env = process.env): ServerStatus["secrets"] {
  return SECRET_NAMES.map((name) => ({ name, set: Boolean(env[name]) }));
}

/**
 * `text` with every secret's value replaced, and the password inside `MONGODB_URI` too, so an
 * error that quotes one never shows it (SEC-4). Values shorter than 4 characters are left alone,
 * as replacing them would garble the text.
 */
export function redact(text: string, env: Env = process.env): string {
  const secrets = new Set<string>();
  for (const name of SECRET_NAMES) if (env[name]) secrets.add(env[name]);
  const password = /^[^:]+:\/\/[^:@/]*:([^@]*)@/.exec(env.MONGODB_URI ?? "")?.[1];
  if (password) {
    secrets.add(password);
    try {
      secrets.add(decodeURIComponent(password));
    } catch {
      // not percent-encoded correctly: the text as written is enough
    }
  }
  let out = text;
  for (const s of [...secrets].sort((a, b) => b.length - a.length))
    if (s.length >= 4) out = out.split(s).join("•••");
  return out;
}

/** What to do about a database error, from its words (deploy/aws/README.md has the same table). */
export function databaseHint(detail: string): string {
  if (/ENOTFOUND|querySrv/.test(detail))
    return "The cluster's address in MONGODB_URI doesn't exist. Copy the string from Atlas again: the cluster's Connect, then Drivers.";
  if (/bad auth|authentication failed/i.test(detail))
    return "The user name or password in MONGODB_URI is wrong (Atlas, Database Access), or the password has characters such as @ : / ? # % that must be percent-encoded.";
  if (/not authorized|not allowed to do action/i.test(detail))
    return "The database user may not write. Give it the readWrite role (Atlas, Database Access).";
  if (/did not answer within|Server selection timed out|ETIMEDOUT|ECONNREFUSED/i.test(detail))
    return "Nothing answered at MONGODB_URI's address. For Atlas: in Network Access, add this server's IP address (an EC2 instance's elastic IP), or 0.0.0.0/0 for Cloud Run, which has no fixed address; the change takes a minute or two.";
  // Atlas ends the TLS handshake with alert 80 for an address its Network Access list lacks.
  if (/alert internal error|SSL alert number 80/i.test(detail))
    return "Atlas turned the connection away: its Network Access list doesn't have the IP address of the computer connecting (an EC2 instance's elastic IP, 0.0.0.0/0 for Cloud Run, or your own computer's for npm run migrate). Add it there; the change takes a minute or two.";
  if (/scheme|URI|unescaped|parse/i.test(detail))
    return "MONGODB_URI is not a connection string the driver can read. Copy it from Atlas again, and percent-encode the password's special characters.";
  return "Check MONGODB_URI against the string Atlas shows, and Atlas's Network Access.";
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** ST-8: does the database answer, and under which name? */
export async function checkDatabase(timeoutMs: number = DATABASE_CHECK_MS): Promise<DatabaseCheck> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`The database did not answer within ${timeoutMs / 1000} s.`)),
      timeoutMs,
    );
  });
  try {
    const db = await Promise.race([getDb(), late]);
    await Promise.race([db.command({ ping: 1 }), late]);
    const name = db.databaseName;
    if (name === "test")
      return {
        state: "warning",
        name,
        detail: `The database answers, but SPOT keeps its data in the one named "test": MONGODB_URI names no database.`,
        hint: 'Add the database\'s name after mongodb.net/ in MONGODB_URI, as in ...mongodb.net/spot?retryWrites=true. Data already saved stays in "test".',
      };
    const warnings = databaseWarnings();
    if (warnings.length > 0)
      return {
        state: "warning",
        name,
        detail: redact(
          `The database answers, but SPOT could not bring its schema up to date: ${warnings.join(" ")}`,
        ),
        hint: SCHEMA_HINT,
      };
    return { state: "ok", name, detail: `The database answers. SPOT keeps its data in "${name}".` };
  } catch (error) {
    if (error instanceof DatabaseUnavailable && error.reason === "not-set")
      return {
        state: "not set",
        detail: "MONGODB_URI is not set, so SPOT can't load or save anything.",
        hint: SET_A_SECRET,
      };
    const detail = redact(error instanceof DatabaseUnavailable ? error.detail : messageOf(error));
    return { state: "problem", detail, hint: databaseHint(detail) };
  } finally {
    clearTimeout(timer);
  }
}

/** ST-8: does TBA accept the key? `/status` answers any valid key, whatever the team or event. */
export async function checkTba(
  key: string | undefined = process.env.TBA_API_KEY,
  fetchImpl: typeof fetch = fetch,
): Promise<Check> {
  if (!key)
    return {
      state: "not set",
      detail: "TBA_API_KEY is not set, so SPOT can't read schedules, results or COPRs from TBA.",
      hint: SET_A_SECRET,
    };
  try {
    const status = (await tbaGet("/status", key, fetchImpl)) as { current_season?: unknown };
    const season = typeof status?.current_season === "number" ? status.current_season : null;
    return {
      state: "ok",
      detail: season
        ? `TBA accepts the key. Its current season is ${season}.`
        : "TBA accepts the key.",
    };
  } catch (error) {
    if (error instanceof TbaError && error.reason === "refused")
      return {
        state: "problem",
        detail: "TBA refused the key.",
        hint:
          "Copy the read API key again from thebluealliance.com (Account), then set TBA_API_KEY to it. " +
          SET_A_SECRET,
      };
    if (error instanceof TbaError && error.reason === "unreachable")
      return {
        state: "problem",
        detail: "The server could not reach The Blue Alliance.",
        hint: "Check that the server reaches the internet. If it does, TBA itself may be down: try again later.",
      };
    return { state: "problem", detail: redact(messageOf(error)) };
  }
}

const checkedSeasons = new Map<string, { key: string; check: SeasonCheck }>();

/**
 * What config:check finds in each season (TR-10), the active one first, with the pipeline run on
 * generated matches as `npm run config:check` runs it. Checked again only when a file changed.
 */
export function seasonChecks(root: string = process.cwd()): SeasonCheck[] {
  return listSeasons(root).map((season) => {
    const sources = readSeason(season, root);
    const key = versionOf(CONFIG_FILES.map((kind) => sources[kind] ?? "").join("\0"));
    const kept = checkedSeasons.get(`${root}\0${season.name}`);
    if (kept?.key === key) return kept.check;
    const report = checkConfiguration(sources);
    const check: SeasonCheck = {
      name: season.name,
      folder: season.folder,
      errors: report.errors,
      warnings: report.warnings,
      skipped: report.skipped,
      findings: report.findings,
    };
    checkedSeasons.set(`${root}\0${season.name}`, { key, check });
    return check;
  });
}

/** The running build's id, read from `.next/BUILD_ID` in production; null otherwise. */
export function buildId(): string | null {
  if (process.env.NODE_ENV !== "production") return null;
  try {
    return readFileSync(join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    return null;
  }
}

/** Everything the settings page shows. */
export async function serverStatus({
  fetch: fetchImpl = fetch,
}: { fetch?: typeof fetch } = {}): Promise<ServerStatus> {
  const [database, tba] = await Promise.all([
    checkDatabase(),
    checkTba(process.env.TBA_API_KEY, fetchImpl),
  ]);
  return {
    version,
    build: buildId(),
    secrets: secretsSet(),
    database,
    tba,
    seasons: seasonChecks(),
  };
}
