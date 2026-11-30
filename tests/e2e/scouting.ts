/**
 * Phones, scouting and MongoDB for the acceptance tests (#363, #417): a phone held sideways whose
 * clock the test moves, signing in from the roster, accepting a robot, pressing buttons, and
 * reading back what MongoDB stored.
 */
import { devices, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { MongoClient } from "mongodb";
import type { MatchLevel, TeamMatchPerformance } from "../../src/data/types";
import { COLLECTIONS, validateDocument } from "../../src/data/validate";
import { E2E_JOIN_CODE, E2E_MONGO_URI } from "./fixtures";

export const PHONE = devices["Pixel 7 landscape"];

/** A phone held sideways, whose clock the test moves. */
export async function phone(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ ...PHONE });
  const page = await context.newPage();
  await page.clock.install();
  return { context, page };
}

/** Sign in from the roster the join code's link opens (SEC-3b). */
export async function signIn(page: Page, name: string, joinCode = E2E_JOIN_CODE) {
  await page.goto(`/?join=${joinCode}`);
  await page.getByRole("list", { name: "Roster" }).getByRole("button", { name }).click();
  await expect(page.getByText(`Signed in as ${name}`)).toBeVisible();
  await expect(page.getByTestId("connection")).toHaveText("Connected");
}

/** Accept the robot the registry assigned in `match`, and return its team. */
export async function accept(page: Page, match: string): Promise<string> {
  const dialog = page.getByRole("alertdialog", { name: "Match information" });
  await expect(dialog).toContainText(`in ${match}.`);
  const team = /assigned team (\w+) in/.exec((await dialog.textContent())!)![1];
  await dialog.getByRole("button", { name: "OK" }).click();
  return team;
}

export function screen(page: Page) {
  const region = page.getByRole("region", { name: "Scouting screen" });
  return {
    button: (id: string) => region.locator(`[data-button="${id}"]`),
    clock: region.locator('[data-button="startGame"]'),
    readout: page.getByTestId("last-actions"),
  };
}

/** Start the clock and record two presses of 2026's auto. */
export async function scoutAuto(page: Page) {
  const s = screen(page);
  await s.button("preloadFuel").click();
  await s.clock.click();
  await s.button("AttemptL1").click();
  await s.button("StartShooting").click();
  await expect(s.readout).toHaveText("startGame ➔ AttemptL1 ➔ StartShooting");
}

/** Run the clock out and press Submit Match. */
export async function finish(page: Page) {
  const s = screen(page);
  await page.clock.fastForward("03:00");
  await expect(s.clock).toHaveText("Submit Match");
  await s.clock.click();
}

export async function signOut(page: Page) {
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to scout" })).toBeVisible();
}

/** A scouter's card on the admin page. */
export const card = (admin: Page, name: string) =>
  admin.getByRole("list", { name: "Signed-in scouters" }).getByRole("listitem", { name });

/** What MongoDB holds for one match of an event, oldest first. */
export async function stored(
  eventId: string,
  level: MatchLevel,
  matchNumber: number,
): Promise<TeamMatchPerformance[]> {
  const client = await MongoClient.connect(E2E_MONGO_URI);
  try {
    return await client
      .db()
      .collection<TeamMatchPerformance>(COLLECTIONS["team-match-performance"])
      .find({ eventId, level, matchNumber })
      .sort({ submittedAt: 1 })
      .toArray();
  } finally {
    await client.close();
  }
}

/** Every stored record is a valid document (DV-1), as the collection's own validator also says. */
export function expectValid(records: TeamMatchPerformance[]) {
  for (const r of records) expect(validateDocument("team-match-performance", r).issues).toEqual([]);
}
