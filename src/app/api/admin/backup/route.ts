/**
 * A backup of SPOT's database, downloaded from the settings page (#449, ST-15): the same file
 * `npm run backup` writes and `npm run restore` reads (`src/backup/backup.ts`, docs/spec/21 §7).
 *
 * GET → `spot-backup-<time>.json.gz`. It holds every scouter's name (SEC-8), so it is the
 * admin's alone, on a demo too: `src/proxy.ts` refuses a demo's visitors, and the route checks
 * the session again itself, in case a change to the proxy ever opens it.
 */
import type { NextRequest } from "next/server";
import { ADMIN_COOKIE, verifyAdminSession } from "@/auth/admin-session";
import { backupFileName, encodeBackup, readBackup } from "@/backup/backup";
import { getDb } from "@/db/client";
import { refusalResponse } from "@/lib/refusal";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!(await verifyAdminSession(request.cookies.get(ADMIN_COOKIE)?.value)))
    return Response.json(
      { error: "admin-sign-in", message: "Sign in as an admin first." },
      { status: 401 },
    );
  try {
    const now = new Date();
    const backup = await readBackup(await getDb(), {
      now,
      spot: process.env.SPOT_VERSION ?? "unknown",
    });
    return new Response(new Uint8Array(encodeBackup(backup)), {
      headers: {
        "content-type": "application/gzip",
        "content-disposition": `attachment; filename="${backupFileName(now)}"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return refusalResponse(error);
  }
}
