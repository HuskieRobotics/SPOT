/**
 * What the server has and what answers it, for the settings page (#413; ST-8, R-32, TR-10, SEC-4),
 * behind the admin session that `src/proxy.ts` checks. Read only: secrets are set in the server's
 * environment, never here.
 *
 * GET → `ServerStatus` (`src/server/status.ts`): the version and build, whether each secret is set
 * (never its value), whether the database and TBA answer, and what config:check finds in each
 * season. It answers even when the database does not, so the page can say why.
 */
import { refusalResponse } from "@/lib/refusal";
import { serverStatus } from "@/server/status";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await serverStatus(), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return refusalResponse(error);
  }
}
