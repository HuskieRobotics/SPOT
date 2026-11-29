/**
 * The roster for admins (SEC-6, SEC-6a, #357), behind the admin session that `src/proxy.ts`
 * checks.
 *
 * GET  → `{ scouters: [{ id, name }] }`, by name: the roster devices sign in from
 *      `?all=1` → `{ scouters: [{ id, name, legacy, aliases }] }`: every scouter, records rebuilt
 *      from v5 data too, for merging (#414)
 * POST `{ action: "rename", scouterId, name }` → `{ scouter: { id, name } }`: correct a name a
 *      student misspelled when adding themselves. Devices see it the next time they read the
 *      roster. 404 if there is no such scouter.
 *      `{ action: "merge", keep, merge }` → `{ scouter: { id, name, aliases } }`: merge a scouter
 *      added twice under two IDs (SEC-6, SEC-6a, #414). `merge` becomes an alias of `keep`, and
 *      records scouted under it show `keep`'s name; none is rewritten. 400 for the same ID twice,
 *      or keeping a v5 record over one with a student ID; 404 for an ID with no record.
 */
import { getDb } from "@/db/client";
import { allScouters, mergeScouters, renameScouter, rosterFor } from "@/db/scouters";
import { Refusal, refusalResponse } from "@/lib/refusal";
import { jsonBody, nameFrom, scouterIdFrom } from "@/sessions/input";

export const dynamic = "force-dynamic";

/** An ID as stored: a student ID, or a v5 record's old concatenated name. */
function storedIdFrom(value: unknown, what: string): string {
  if (typeof value === "string" && value.length > 0 && value.length <= 200) return value;
  throw new Refusal(400, "scouter-id", `Choose the scouter to ${what}.`);
}

export async function GET(request?: Request) {
  try {
    const db = await getDb();
    if (request && new URL(request.url).searchParams.has("all"))
      return Response.json({ scouters: await allScouters(db) });
    return Response.json({ scouters: await rosterFor(db) });
  } catch (error) {
    return refusalResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = await jsonBody(request);
    if (body.action === "merge") {
      const keep = storedIdFrom(body.keep, "keep");
      const merge = storedIdFrom(body.merge, "merge into it");
      const result = await mergeScouters(await getDb(), keep, merge);
      if (result.status === "same")
        throw new Refusal(400, "same", "Choose two different scouters.");
      if (result.status === "keep-legacy")
        throw new Refusal(
          400,
          "keep-legacy",
          "Keep the scouter with a student ID, and merge the record rebuilt from v5 into it.",
        );
      if (result.status === "missing")
        throw new Refusal(404, "not-found", `There is no scouter ${result.id}.`);
      const { scouter } = result;
      return Response.json({
        scouter: { id: scouter._id, name: scouter.displayName, aliases: scouter.aliases },
      });
    }
    if (body.action !== "rename")
      throw new Refusal(400, "action", "The action must be rename or merge.");
    const id = scouterIdFrom(body.scouterId);
    const name = nameFrom(body.name);
    const scouter = await renameScouter(await getDb(), id, name);
    if (!scouter) throw new Refusal(404, "not-found", `There is no scouter with student ID ${id}.`);
    return Response.json({ scouter: { id: scouter._id, name: scouter.displayName } });
  } catch (error) {
    return refusalResponse(error);
  }
}
