/**
 * Resetting a demo (#374, AD-27, DM-MODE-4), behind the admin session that `src/proxy.ts` checks:
 * on a demo, a visitor's change is refused there, so only the team's own admin resets it.
 *
 * POST `{ action: "reset" }` → `{ event, joinCode }`: every device signs in again, and the demo's
 * event is cleared of what visitors added and generated afresh, with the same join code.
 */
import { getDb } from "@/db/client";
import { isDemo } from "@/demo/mode";
import { resetDemo } from "@/demo/seed";
import { jsonBody } from "@/sessions/input";
import { getRuntime, Refusal, refusalResponse } from "@/sessions/runtime";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await jsonBody(request);
    if (body.action !== "reset") throw new Refusal(400, "action", "The action must be reset.");
    if (!isDemo())
      throw new Refusal(
        409,
        "not-a-demo",
        "This server is not a demo (SPOT_DEMO is not true), so there is nothing to reset.",
      );
    const db = await getDb();
    const event = await (await getRuntime()).restart(() => resetDemo(db));
    return Response.json({ event: event.code, joinCode: event.joinCode });
  } catch (error) {
    return refusalResponse(error);
  }
}
