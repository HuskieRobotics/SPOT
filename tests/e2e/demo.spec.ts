/**
 * Demo mode (#374), on the demo server: the same build with `SPOT_DEMO=true`, on an empty database
 * it seeds itself (`tests/e2e/server.ts`, project "demo" in playwright.config.ts).
 *
 * - DM-MODE-1, DM-MODE-2 (T-5, T-6): a visitor signs in with the code the landing page shows, is
 *   let into a match with no admin, scouts it, submits, sees it in the team view, and is given a
 *   robot in the next match at once.
 * - #440: the match is the 2025 game (`config/demo`), with a team no FRC team has.
 * - DM-MODE-5: every page says it is a demo, and the data is made up.
 * - DM-MODE-6: the admin pages are open to look at, and a change is refused with the reason.
 */
import { expect, test, type Page, type Route } from "@playwright/test";
import { DEMO_SCOUTED, DEMO_TEAMS } from "../../src/demo/mode";
import { E2E_ADMIN_PASSWORD } from "./fixtures";

function screen(page: Page) {
  const region = page.getByRole("region", { name: "Scouting screen" });
  return {
    button: (id: string) => region.locator(`[data-button="${id}"]`),
    clock: region.locator('[data-button="startGame"]'),
  };
}

test("DM-MODE-1, DM-MODE-2, DM-MODE-5, AN-27, #440: sign in with the shown code, scout a made-up team alone, and see it in analysis", async ({
  page,
  context,
}) => {
  await page.clock.install();
  await page.goto("/");
  await expect(page.getByRole("note", { name: "This is a demo of SPOT" })).toBeVisible();

  // The landing page shows the demo's join code (decided 2026-11-29), and says it is made up (#440).
  const shown = page.getByTestId("demo-join-code");
  await expect(shown).toContainText(
    "This is a demo of SPOT. Everything in it is made up: the teams, the matches and the results. Its join code is",
  );
  await shown.getByRole("button", { name: "Use the demo's code" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "I'm not on the list" }).click();
  await expect(page.getByText("On a demo, any ID and name will do")).toBeVisible();

  // Held a moment, so the waiting page shows what happens at a real event before a robot arrives.
  let held: Route | null = null;
  await page.route("**/api/scouter/stream**", (route) => {
    held = route;
  });
  await page.getByLabel("Student ID").fill("visitor-e2e");
  await page.getByLabel("Full name").fill("Pat Visitor");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("demo-waiting")).toContainText(
    "At a real event, scouters wait here until six are ready, or until an admin lets them in",
  );
  await expect.poll(() => held !== null).toBe(true);
  await held!.continue();
  await page.unroute("**/api/scouter/stream**");

  // A robot in the first match the generated event left unscouted (the 52nd), and in at once.
  const dialog = page.getByRole("alertdialog", { name: "Match information" });
  await expect(dialog).toContainText(`in Qual ${DEMO_SCOUTED + 1}.`);
  const team = /team (\d+)/.exec((await dialog.textContent())!)![1];
  expect(DEMO_TEAMS).toContain(team); // 99001 to 99038: no FRC team's number (#440)
  await dialog.getByRole("button", { name: "OK" }).click();
  const s = screen(page);
  await expect(s.clock).toBeVisible();
  // The 2025 game: its preload buttons, before the clock starts (#440).
  await expect(s.button("preloadCoral")).toBeVisible();

  // The team's view before: the generated event's matches.
  const analysis = await context.newPage();
  await analysis.goto(`/analysis?event=demo_event&team=${team}`);
  await expect(analysis.getByRole("note", { name: "This is a demo of SPOT" })).toHaveText("DEMO");
  await expect(analysis.getByTestId("demo-note")).toContainText(
    "everything in it is made up: the teams, the matches and the results",
  );
  const notes = analysis.getByTestId("team-notes");
  await expect(notes).toContainText("scouted");
  const before = Number(/(\d+) match/.exec((await notes.textContent())!)![1]);

  // Scout the match, and submit.
  await s.clock.click();
  await expect(s.clock).toContainText("| Auto");
  await page.clock.fastForward("03:00");
  await expect(s.clock).toHaveText("Submit Match");
  await s.clock.click();

  // The next match comes up at once, with a robot in it (DM-MODE-2).
  await expect(dialog).toContainText(`in Qual ${DEMO_SCOUTED + 2}.`);

  // DM-MODE-1: the match is in the team's view.
  await analysis.reload();
  await expect(notes).toContainText(`${before + 1} matches scouted`);
});

test("DM-MODE-5, DM-MODE-6, AD-27, ST-15: the admin pages are open to look at, a change says why it is refused, and Settings links the demo's admin to signing in", async ({
  page,
}) => {
  await page.goto("/admin/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByTestId("demo-note")).toContainText(
    "you can look at every admin page, but not change anything",
  );
  await expect(page.getByRole("note", { name: "This is a demo of SPOT" })).toBeVisible();

  // The reset is the team's own admin's; a visitor is told why not.
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Reset the demo" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "This is a demo of SPOT" }),
  ).toContainText("you can look at every admin page, but not change anything");

  // The edit page lists the generated records.
  await page.goto("/admin/edit");
  await expect(page.getByTestId("demo-note")).toBeVisible();

  // #440: no admin page asks for the password on a demo, so the reset panel links the demo's
  // admin to signing in, and back to Settings, where the link is no longer needed.
  await page.goto("/admin/settings");
  // ST-15: a backup holds every name visitors entered, so it is the demo's admin's alone.
  await expect(page.getByTestId("backup-admin-only")).toContainText("Only the demo's own admin");
  await expect(page.getByRole("button", { name: "Download a backup" })).toHaveCount(0);
  const signIn = page.getByTestId("demo-sign-in");
  await expect(signIn).toContainText("Only the demo's own admin can reset it");
  await signIn.getByRole("link", { name: "signing in" }).click();
  await page.getByLabel("Admin password").fill(E2E_ADMIN_PASSWORD);
  // Back on Settings, the panel asks whether this browser is signed in.
  const asked = page.waitForResponse(
    (r) => r.url().endsWith("/api/admin/session") && r.request().method() === "GET",
  );
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin\/settings$/);
  expect(await (await asked).json()).toMatchObject({ signedIn: true });
  await expect(page.getByRole("button", { name: "Reset the demo" })).toBeVisible();
  await expect(signIn).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download a backup" })).toBeVisible();
});
