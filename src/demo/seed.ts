/**
 * The demo's event (DM-MODE-4, #374, decided 2026-11-29): generated from the active season's
 * configuration by doc 22's generator, so analysis has every team to show beside a visitor's
 * match, and so it works for whatever game is active.
 *
 * - 60 qualifications are scheduled and the first 40 scouted, with TBA-style results and component
 *   OPRs for those 40. The current match is the 41st, so a visitor's record is the only one for
 *   its robot.
 * - A demo keeps a database of its own: seeding and resetting refuse one that holds any other
 *   event, so a reset can clear the roster, and real data is never touched (DM-MODE-4).
 * - The generated records name no scouter on the roster. Visitors add themselves at sign-in,
 *   and two visitors never pick the same pretend name and sign each other out.
 * - A reset (AD-27) clears the event's records, deleted records, sessions, assignments, schedule
 *   and TBA copy, and the roster, then seeds again. The event keeps its id and join code.
 */
import type { Db } from "mongodb";
import { ACTIVE_SEASON, findSeason, readSeason } from "@/config/load";
import type { AnalysisPipelineConfig, MatchScoutingConfig } from "@/config/types";
import { toTeamKey } from "@/data/team";
import { DEFAULT_TENANT, type ScheduledMatch, type SpotEvent, type TenantId } from "@/data/types";
import { createEvent, eventCollection } from "@/db/events";
import { deletedCollection, performanceCollection } from "@/db/performances";
import { scheduleCollection, updateSchedule } from "@/db/schedules";
import { scouterCollection } from "@/db/scouters";
import { assignmentCollection, sessionCollection } from "@/db/sessions";
import { updateSettings } from "@/db/settings";
import { saveTbaData, tbaDataCollection } from "@/db/tba-data";
import { generate } from "@/generate/synthetic";
import { generateTba } from "@/generate/synthetic-tba";
import { Refusal } from "@/lib/refusal";
import {
  DEMO_EVENT_CODE,
  DEMO_LABEL,
  DEMO_MATCHES,
  DEMO_SCOUTED,
  DEMO_SEED,
  DEMO_TBA_KEY,
} from "./mode";

export interface DemoOptions {
  tenantId?: TenantId;
  now?: number;
  /** The configuration to generate with; by default the active season's. */
  config?: { ms: MatchScoutingConfig; pipeline: AnalysisPipelineConfig };
}

/** The active season's match-scouting and pipeline files, which the demo is generated from. */
function activeConfig(): { ms: MatchScoutingConfig; pipeline: AnalysisPipelineConfig } {
  const season = findSeason(ACTIVE_SEASON);
  const sources = season ? readSeason(season) : {};
  try {
    return {
      ms: JSON.parse(sources["match-scouting"] ?? "") as MatchScoutingConfig,
      pipeline: JSON.parse(sources["analysis-pipeline"] ?? "") as AnalysisPipelineConfig,
    };
  } catch {
    throw new Refusal(
      500,
      "config",
      "The demo is generated from config/match-scouting.json and config/analysis-pipeline.json, and one of them could not be read. npm run config:check says why.",
    );
  }
}

/** Refuse a database that holds any event but the demo's (DM-MODE-4). */
async function ownDatabase(db: Db, tenantId: TenantId) {
  const others = await eventCollection(db)
    .find({ tenantId, code: { $ne: DEMO_EVENT_CODE } }, { projection: { code: 1 }, limit: 5 })
    .toArray();
  if (others.length > 0)
    throw new Refusal(
      409,
      "demo-needs-own-database",
      `Demo mode needs a database of its own, and this one holds other events (${others.map((e) => e.code).join(", ")}). Point MONGODB_URI at an empty database.`,
    );
}

/** The schedule's qualifications, from the generated lineups: red first, then blue. */
function scheduleOf(
  matches: readonly { match_number: number; alliances: Record<string, { team_keys: string[] }> }[],
): ScheduledMatch[] {
  const three = (keys: string[] = []) =>
    [0, 1, 2].map((i) => (keys[i] ? toTeamKey(keys[i]) : null)) as ScheduledMatch["red"];
  return matches.map((m) => ({
    level: "qual",
    number: m.match_number,
    key: `${DEMO_TBA_KEY}_qm${m.match_number}`,
    red: three(m.alliances.red?.team_keys),
    blue: three(m.alliances.blue?.team_keys),
  }));
}

/** Generate the event's data into it: records, schedule and TBA copy; and make it active. */
async function fill(db: Db, event: SpotEvent, now: number, options: DemoOptions) {
  const { ms, pipeline } = options.config ?? activeConfig();
  const enrichment = pipeline.enrichment.tba;
  const { performances } = generate({
    config: ms,
    seed: DEMO_SEED,
    matches: DEMO_MATCHES,
    eventId: event._id,
    eventCode: event.code,
    tenantId: event.tenantId,
    now,
  });
  const scouted = performances.filter((p) => p.matchNumber <= DEMO_SCOUTED);
  // The lineups of every match, for the schedule; results only for the matches played.
  const schedule = scheduleOf(generateTba(performances, { enrichment, seed: DEMO_SEED }).matches);
  const results = generateTba(scouted, { enrichment, seed: DEMO_SEED });

  if (scouted.length > 0) await performanceCollection(db).insertMany(scouted);
  await updateSchedule(
    db,
    event._id,
    {
      tba: { matches: schedule, fetchedAt: now },
      manual: [],
      currentMatch: { level: "qual", number: DEMO_SCOUTED + 1 },
    },
    { tenantId: event.tenantId, now },
  );
  await saveTbaData(db, {
    _id: event._id,
    tenantId: event.tenantId,
    eventId: event._id,
    tbaKey: DEMO_TBA_KEY,
    matches: [...results.matches],
    coprs: results.coprs,
    teams: [...new Set(performances.map((p) => p.team))].map((team) => ({ team, nickname: null })),
    fetchedAt: now,
  });
  await updateSettings(db, { activeEventId: event._id }, { tenantId: event.tenantId, now });
}

/** The demo's event, or null before it is seeded. */
export function demoEvent(db: Db, tenantId: TenantId = DEFAULT_TENANT): Promise<SpotEvent | null> {
  return eventCollection(db).findOne({ tenantId, code: DEMO_EVENT_CODE });
}

/** The demo's event, seeding it first if the database has none (an empty database). */
export async function seedDemo(db: Db, options: DemoOptions = {}): Promise<SpotEvent> {
  const tenantId = options.tenantId ?? DEFAULT_TENANT;
  const now = options.now ?? Date.now();
  const existing = await demoEvent(db, tenantId);
  if (existing) return existing;
  await ownDatabase(db, tenantId);
  let event: SpotEvent;
  try {
    event = await createEvent(db, { tbaKey: DEMO_TBA_KEY, label: DEMO_LABEL, tenantId, now });
  } catch (error) {
    // Another request seeding it at the same moment won (the code is unique): it fills it.
    const theirs = (error as { code?: unknown }).code === 11000 && (await demoEvent(db, tenantId));
    if (theirs) return theirs;
    throw error;
  }
  await fill(db, event, now, options);
  return event;
}

/**
 * Clear what visitors added and seed again (AD-27). The runtime signs every device out and forgets
 * the event's sessions first (`Runtime.restart`), so nothing it saves behind brings them back.
 */
export async function resetDemo(db: Db, options: DemoOptions = {}): Promise<SpotEvent> {
  const tenantId = options.tenantId ?? DEFAULT_TENANT;
  const now = options.now ?? Date.now();
  await ownDatabase(db, tenantId);
  const event = await demoEvent(db, tenantId);
  if (!event) return seedDemo(db, options);
  const ofEvent = { tenantId, eventId: event._id };
  await Promise.all([
    performanceCollection(db).deleteMany(ofEvent),
    deletedCollection(db).deleteMany(ofEvent),
    sessionCollection(db).deleteMany(ofEvent),
    assignmentCollection(db).deleteMany(ofEvent),
    scheduleCollection(db).deleteOne({ _id: event._id, tenantId }),
    tbaDataCollection(db).deleteOne({ _id: event._id, tenantId }),
    scouterCollection(db).deleteMany({ tenantId }),
  ]);
  await fill(db, event, now, options);
  return event;
}

let seeding: Promise<SpotEvent> | null = null;

/** `seedDemo` once per process; a failure is tried again on the next call. */
export function ensureDemo(db: Db): Promise<SpotEvent> {
  seeding ??= seedDemo(db).catch((error: unknown) => {
    seeding = null;
    throw error;
  });
  return seeding;
}
