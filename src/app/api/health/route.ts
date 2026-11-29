/**
 * Is SPOT up (#412)? For the deploy recipes, which wait for it after starting a new build, for
 * the notice every page shows when the database is missing (ST-1, #413), and for anyone checking a
 * server. Public, as it says nothing private: an error that quotes a secret has it removed.
 *
 * GET → 200 `{ status: "ok", database: "ok", build }`, or 503 `{ status: "unavailable",
 * database: "not set" | "unreachable", build, message, hint }` when `MONGODB_URI` is not set or
 * the database does not answer within 3 s. `build` is the running build's id (`.next/BUILD_ID`),
 * so a recipe can tell the new build from the old; null under `next dev`.
 */
import { buildId, checkDatabase } from "@/server/status";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

export async function GET() {
  const build = buildId();
  const database = await checkDatabase();
  if (database.state === "ok" || database.state === "warning")
    return Response.json({ status: "ok", database: "ok", build }, { headers: noStore });
  return Response.json(
    {
      status: "unavailable",
      database: database.state === "not set" ? "not set" : "unreachable",
      build,
      message: database.detail,
      hint: database.hint,
    },
    { status: 503, headers: noStore },
  );
}
