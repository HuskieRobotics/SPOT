/**
 * A demo's database must be its own (DM-MODE-4, #374), and nothing a demo opens up is open until
 * SPOT has checked that it is.
 *
 * `SPOT_DEMO=true` with `MONGODB_URI` still naming a team's real database would otherwise open
 * its admin pages to anyone to read, students' names included, and let the runtime run its matches.
 * So a demo stays shut like a team's server, and its runtime waits for an admin, until a check
 * finds no event in the database but the demo's own. A check that passes is kept for the process;
 * one that fails is tried again on the next request.
 *
 * The answer is kept on `globalThis`, as the database client is, because proxy and the route
 * handlers are bundled apart and do not share modules.
 */
import type { Db } from "mongodb";
import { DEFAULT_TENANT, type TenantId } from "@/data/types";
import { eventCollection } from "@/db/events";
import { Refusal } from "@/lib/refusal";
import { DEMO_EVENT_CODE, isDemo } from "./mode";

const store = globalThis as typeof globalThis & { __spotDemoDatabase?: boolean };

/** Refuse a database that holds any event but the demo's (DM-MODE-4); remember one that doesn't. */
export async function ownDatabase(db: Db, tenantId: TenantId = DEFAULT_TENANT): Promise<void> {
  const others = await eventCollection(db)
    .find({ tenantId, code: { $ne: DEMO_EVENT_CODE } }, { projection: { code: 1 }, limit: 5 })
    .toArray();
  if (others.length > 0)
    throw new Refusal(
      409,
      "demo-needs-own-database",
      `Demo mode needs a database of its own, and this one holds other events (${others.map((e) => e.code).join(", ")}). Point MONGODB_URI at an empty database. Until then, this server stays shut like any team's.`,
    );
  store.__spotDemoDatabase = true;
}

/** This server is a demo, and its database has been found to be its own. */
export function demoActive(): boolean {
  return isDemo() && store.__spotDemoDatabase === true;
}

/**
 * `demoActive`, checking the database first if no check has passed yet. False when the database
 * holds other events or does not answer: a demo then stays shut.
 */
export async function demoOpen(): Promise<boolean> {
  if (!isDemo()) return false;
  if (demoActive()) return true;
  try {
    const { getDb } = await import("@/db/client");
    await ownDatabase(await getDb());
    return true;
  } catch {
    return false;
  }
}

/** For tests: as if no check had run. */
export function forgetDemoDatabase(): void {
  delete store.__spotDemoDatabase;
}
