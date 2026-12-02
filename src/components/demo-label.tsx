"use client";

/**
 * DM-MODE-5 (#374, replacing #218's copies): every page of a demo says so, from one component in
 * the root layout.
 *
 * - **Every page** has a small "Demo" tag in the corner. It is drawn over everything, the
 *   scouting screen too, which fills the whole screen, and taps pass through it. A screen reader
 *   reads it as a demo whose data is made up.
 * - **The admin and analysis pages** also have a line at the top saying what a visitor can do
 *   there. The analysis pages say plainly that the teams and results are made up (#440): the
 *   team numbers are 99001 and up, which no FRC team has.
 * - **The sign-in and waiting screens** say more about scouting (`sign-in-screen.tsx`,
 *   `waiting-page.tsx`).
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useDemo, type DemoInfo } from "@/lib/demo";

/** What a visitor can do on the page, for the admin and analysis pages. */
function noteFor(pathname: string, demo: DemoInfo): React.ReactNode {
  const on = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if (on("/admin"))
    return (
      <>
        This is a demo: you can look at every admin page, but not change anything.{" "}
        <Link href="/" className="underline underline-offset-4">
          Scout a match
        </Link>{" "}
        to see it in analysis.
      </>
    );
  if (on("/analysis"))
    return (
      <>
        This is a demo, and everything in it is made up: the teams, the matches and the results. The
        first {demo.scouted ?? "few"} matches are already scouted. A match you{" "}
        <Link href="/" className="underline underline-offset-4">
          scout
        </Link>{" "}
        shows here once you submit it.
      </>
    );
  return null;
}

export function DemoLabel() {
  const demo = useDemo();
  const pathname = usePathname();
  if (!demo?.demo) return null;
  const note = noteFor(pathname, demo);
  return (
    <>
      {note && (
        <p
          data-testid="demo-note"
          className="border-b border-l-4 border-l-amber-400 bg-amber-50 px-4 py-2 text-sm text-black dark:bg-amber-950 dark:text-amber-50"
        >
          {note}
        </p>
      )}
      <div
        role="note"
        aria-label="This is a demo of SPOT. Everything in it is made up."
        data-testid="demo-label"
        className="right-safe-2 bottom-safe-2 pointer-events-none fixed z-[100] rounded-full bg-amber-400 px-3 py-0.5 text-xs font-bold tracking-wide text-black shadow"
      >
        DEMO
      </div>
    </>
  );
}
