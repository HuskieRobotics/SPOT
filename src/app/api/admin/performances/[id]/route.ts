/**
 * One record on the edit page (#410; document 07 AD-13 to AD-15, RT-35, SEC-5), behind the admin
 * session that `src/proxy.ts` checks. Every answer is 404 for a record this server does not have.
 *
 * GET    → `{ actions }`: the record's actions in order (AD-13)
 * POST   `{ action: "flag", reason }` → flag it for review, with a reason anyone may read
 *        (AD-13a, AD-14, SEC-8); an empty reason is none. 400 for a reason over 300 characters.
 *        `{ action: "unflag" }` → clear the flag, so no rule flags it again
 *        `{ action: "promote" }` → make it the record analysis uses for its robot and match (RT-35)
 *        `{ action: "correct", level, matchNumber, team }` → move it to that match and team
 *        (#414), which the event's schedule must have; both robots' records are settled again.
 *        400 for a match or team the schedule lacks, or the place the record already is
 * DELETE → delete it (AD-15). It is kept apart, so a copy sent again is not stored (DV-20); if it
 *        was the record analysis used, the rules pick one of the robot's others.
 * POST and DELETE answer `{ ok: true }`.
 */
import { getDb } from "@/db/client";
import { getPerformance } from "@/db/performances";
import { effectiveMatches, getSchedule } from "@/db/schedules";
import { toTeamKey } from "@/data/team";
import type { TeamMatchPerformance } from "@/data/types";
import { matchLabel } from "@/schedule/labels";
import { Refusal, refusalResponse } from "@/lib/refusal";
import { jsonBody } from "@/sessions/input";
import { getRuntime } from "@/sessions/runtime";
import type { Db } from "mongodb";
import {
  correctRecord,
  deleteRecord,
  MAX_FLAG_REASON,
  promoteRecord,
  setFlag,
  type EditOptions,
  type Target,
} from "@/submissions/edits";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const NOT_FOUND = new Refusal(
  404,
  "not-found",
  "There is no such record. Someone may have deleted it; reload the page.",
);

async function recordId({ params }: Context): Promise<string> {
  const { id } = await params;
  if (!/^[0-9a-f]{24}$/.test(id)) throw NOT_FOUND;
  return id;
}

async function editOptions(): Promise<EditOptions> {
  const runtime = await getRuntime();
  return { assignmentOf: (...match) => runtime.assignmentOf(...match) };
}

function reasonFrom(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Refusal(400, "reason", "The reason must be text.");
  const reason = value.trim().replace(/\s+/g, " ");
  if (reason.length > MAX_FLAG_REASON)
    throw new Refusal(
      400,
      "reason",
      `Keep the reason to ${MAX_FLAG_REASON} characters; it has ${reason.length}.`,
    );
  return reason === "" ? null : reason;
}

/**
 * #414: where the admin asks to move the record, checked against the event's schedule, so a
 * record never lands on a robot that was not in that match.
 */
async function targetFrom(
  db: Db,
  record: TeamMatchPerformance,
  body: Record<string, unknown>,
): Promise<Target> {
  const level = body.level;
  const matchNumber = body.matchNumber;
  const team = toTeamKey(body.team);
  if ((level !== "qual" && level !== "playoff") || !Number.isInteger(matchNumber) || !team)
    throw new Refusal(
      400,
      "target",
      "Say where the record goes: { level: qual or playoff, matchNumber, team }.",
    );
  const number = matchNumber as number;
  const match = effectiveMatches(await getSchedule(db, record.eventId)).find(
    (m) => m.level === level && m.number === number,
  );
  const name = matchLabel(level, number, match?.key);
  if (!match) throw new Refusal(400, "no-such-match", `This event's schedule has no ${name}.`);
  const robots = [...match.red, ...match.blue].filter((t) => t !== null);
  if (!robots.includes(team))
    throw new Refusal(
      400,
      "not-in-match",
      `Team ${team} is not in ${name}: the schedule has ${robots.join(", ")}.`,
    );
  if (record.level === level && record.matchNumber === number && record.team === team)
    throw new Refusal(400, "same-place", `The record is already ${name}, team ${team}.`);
  return { level, matchNumber: number, team };
}

export async function GET(_request: Request, context: Context) {
  try {
    const record = await getPerformance(await getDb(), await recordId(context));
    if (!record) throw NOT_FOUND;
    return Response.json({ actions: record.actions });
  } catch (error) {
    return refusalResponse(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    const id = await recordId(context);
    const body = await jsonBody(request);
    const db = await getDb();
    const options = await editOptions();
    let done;
    if (body.action === "flag")
      done = await setFlag(db, id, true, reasonFrom(body.reason), options);
    else if (body.action === "unflag") done = await setFlag(db, id, false, null, options);
    else if (body.action === "promote") done = await promoteRecord(db, id, options);
    else if (body.action === "correct") {
      const record = await getPerformance(db, id);
      if (!record) throw NOT_FOUND;
      done = await correctRecord(db, id, await targetFrom(db, record, body), options);
    } else throw new Refusal(400, "action", "The action must be flag, unflag, promote or correct.");
    if (!done) throw NOT_FOUND;
    return Response.json({ ok: true });
  } catch (error) {
    return refusalResponse(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const done = await deleteRecord(await getDb(), await recordId(context), await editOptions());
    if (!done) throw NOT_FOUND;
    return Response.json({ ok: true });
  } catch (error) {
    return refusalResponse(error);
  }
}
