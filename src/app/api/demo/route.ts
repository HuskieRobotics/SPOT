/**
 * Is this server a demo (#374, DM-MODE-1, DM-MODE-5)? Public: every page asks, to show the demo
 * label, and the sign-in screen shows the demo's join code, which is public on a demo (decided
 * 2026-11-29). On a demo, the first ask seeds the demo's event if the database has none: every
 * page asks as it opens, so the first visitor's first page does.
 *
 * GET → `{ demo: false }`, or `{ demo: true, event, joinCode, scouted }`: `scouted` is how many of
 * the generated event's matches come scouted.
 */
import { getDb } from "@/db/client";
import { ensureDemo } from "@/demo/seed";
import { DEMO_SCOUTED, isDemo } from "@/demo/mode";
import { refusalResponse } from "@/lib/refusal";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

export async function GET() {
  if (!isDemo()) return Response.json({ demo: false }, { headers: noStore });
  try {
    const event = await ensureDemo(await getDb());
    return Response.json(
      { demo: true, event: event.code, joinCode: event.joinCode, scouted: DEMO_SCOUTED },
      { headers: noStore },
    );
  } catch (error) {
    return refusalResponse(error);
  }
}
