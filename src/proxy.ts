/**
 * The one place admin requests are checked (SEC-4, SEC-5, #120). See `src/auth/admin-paths.ts`
 * for which paths are admin paths and `src/auth/admin-session.ts` for the cookie.
 *
 * A page without a valid session goes to the sign-in page and comes back afterwards; a route
 * gets 401 with a message, never a redirect, so a script can tell what happened.
 *
 * On a demo (#374, DM-MODE-6, decided 2026-11-29), visitors look but do not change: without a
 * session, admin pages and every read go through, and a change is refused with 403 and why. The
 * team's own admin signs in with the password as anywhere else, and may change anything; a backup
 * is the admin's alone (ST-15), because it holds every name visitors entered. That is
 * only once the database has been found to be the demo's own (`src/demo/database.ts`): a demo
 * pointed at a team's real database stays shut, so its students' names are never shown.
 */
import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_SIGN_IN_PAGE, isAdminApi, isPrivateRead, needsAdmin } from "@/auth/admin-paths";
import { ADMIN_COOKIE, verifyAdminSession } from "@/auth/admin-session";
import { demoOpen } from "@/demo/database";
import { DEMO_ADMIN_ONLY, DEMO_READ_ONLY } from "@/demo/mode";

/** Requests that only read: an admin route's GET reads, or reads TBA again into its copy. */
const READS = new Set(["GET", "HEAD"]);

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (!needsAdmin(pathname)) return NextResponse.next();
  if (await verifyAdminSession(request.cookies.get(ADMIN_COOKIE)?.value))
    return NextResponse.next();
  const demo = await demoOpen();
  // A backup holds every scouter's name, so a demo's visitors may not read it (ST-15).
  if (demo && isPrivateRead(pathname)) return NextResponse.json(DEMO_ADMIN_ONLY, { status: 403 });
  if (demo && READS.has(request.method)) return NextResponse.next();
  if (demo && isAdminApi(pathname)) return NextResponse.json(DEMO_READ_ONLY, { status: 403 });
  if (isAdminApi(pathname))
    return NextResponse.json(
      { error: "admin-sign-in", message: "Sign in as an admin first." },
      { status: 401 },
    );
  const signIn = new URL(ADMIN_SIGN_IN_PAGE, request.url);
  signIn.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(signIn);
}

// Constants only: Next reads the matcher at build time. The proxy checks `needsAdmin` too, so a
// matcher that matches more than it should costs nothing.
export const config = {
  matcher: ["/admin", "/admin/:path*", "/api/admin", "/api/admin/:path*"],
};
