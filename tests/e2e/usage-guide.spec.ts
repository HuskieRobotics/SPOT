import { devices, expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { qrSvg } from "../../src/qr/render";
import { E2E_ADMIN_PASSWORD, E2E_JOIN_CODE } from "./fixtures";
import { accept, card, scoutAuto, screen } from "./scouting";

// #445: the Usage Guide's screenshots (docs/usage-guide/images/), taken on the guide's own server
// (playwright.config.ts) as a scouter, an admin and a reader of the data use SPOT. They are
// compared on Linux, as the module screenshots are: a page that changes fails here until its
// screenshot is taken again (README.md, "Screenshots"). The scouting screen's comes from the
// active configuration, so a new game's changes it (the new-game checklist says so).

/** A Saturday morning at an event, on the phone's clock. */
const MORNING = new Date("2026-03-07T09:58:00-06:00");
const PLACE = { locale: "en-US", timezoneId: "America/Chicago" };

/** A scouter's phone, held upright, whose clock starts on `MORNING`. */
async function phone(browser: Browser) {
  const context = await browser.newContext({
    ...devices["Pixel 7"],
    ...PLACE,
    baseURL: test.info().project.use.baseURL,
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  // The waiting page shuffles its hints; this way, always in the same order.
  await page.addInitScript(() => {
    Math.random = () => 0.5;
  });
  await page.clock.install({ time: MORNING });
  return { context, page };
}

/**
 * Stop the phone's clock, so the hint on the waiting page, the match clock and the time a match
 * was submitted are the same on every run. It runs until then: the app loads on a timer.
 *
 * It stops on a frame: the fake clock draws one every 16 ms from `MORNING`, and the match clock
 * shows the time of the last one drawn. Stopped between two, a match started there would read
 * 156.01 one run and 156.00 the next.
 */
async function stopClock(page: Page) {
  const since = (await page.evaluate(() => Date.now())) + 100 - MORNING.getTime();
  await page.clock.pauseAt(MORNING.getTime() + Math.ceil(since / 16) * 16);
}

/**
 * Compare `target` with the guide's screenshot `name`. `hide` is painted over in the page's own
 * background: what changes with every release, such as the version under the logo.
 */
async function shot(page: Page, name: string, target: Page | Locator = page, hide: Locator[] = []) {
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(target).toHaveScreenshot(`${name}.png`, {
    mask: hide,
    maskColor: background,
    animations: "disabled",
    caret: "hide",
    scale: "css",
  });
}

/** Every chart on the page drawn, so a screenshot never catches one half done. */
async function chartsDrawn(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const charts = [...document.querySelectorAll<HTMLElement>(".js-plotly-plot")];
        return charts.length > 0 && charts.every((c) => c.dataset.drawn === "light");
      }),
    )
    .toBe(true);
}

test("#445: the Usage Guide's screenshots: a scouter, an admin and a reader of the data", async ({
  browser,
  page: admin,
}) => {
  test.setTimeout(120_000);
  const { context, page: scouter } = await phone(browser);
  const version = scouter.getByText(/^v\d+\.\d+/);

  await test.step("the scouter signs in", async () => {
    await scouter.goto("/");
    await expect(scouter.getByLabel("Join code")).toBeVisible();
    await shot(scouter, "sign-in", scouter, [version]);
    await scouter.getByLabel("Join code").fill(E2E_JOIN_CODE);
    await scouter.getByRole("button", { name: "Continue" }).click();
    await expect(scouter.getByRole("list", { name: "Roster" })).toBeVisible();
    await shot(scouter, "find-your-name", scouter, [version]);
    await scouter.getByRole("button", { name: "Jordan Lee" }).click();
    await expect(scouter.getByTestId("connection")).toHaveText("Connected");
    // At once, before the first hint changes (every 7 s).
    await stopClock(scouter);
  });

  await test.step("the admin chooses the first match, and the scouter is given a robot", async () => {
    expect(
      (
        await admin.request.post("/api/admin/session", { data: { password: E2E_ADMIN_PASSWORD } })
      ).status(),
    ).toBe(204);
    await admin.setViewportSize({ width: 1280, height: 1000 });
    await admin.goto("/admin");
    await admin.getByRole("button", { name: "First match" }).click();
    const team = await accept(scouter, "Qual 1");
    await expect(scouter.getByRole("heading", { name: `Qual 1 | Team ${team}` })).toBeVisible();
    await shot(scouter, "waiting");
    // Once the admin page has heard that the scouter pressed OK (it asks every 2.5 s).
    await expect(card(admin, "Jordan Lee")).toContainText("Ready, waiting for the start");
    await shot(admin, "admin-page");
    // Below the schedule, so on its own.
    const scouters = admin.getByRole("list", { name: "Signed-in scouters" });
    await shot(admin, "admin-scouters", admin.locator("section", { has: scouters }));
  });

  await test.step("the match starts, and the scouter scouts it with the phone sideways", async () => {
    await scouter.setViewportSize(devices["Pixel 7 landscape"].viewport);
    await admin.getByRole("button", { name: "Start match" }).click();
    await scoutAuto(scouter);
    // Four seconds into the match, with the presses' feedback over.
    await scouter.clock.runFor(4_000);
    // Exactly four seconds, to the hundredth: the clock stopped on a frame (stopClock).
    await expect(screen(scouter).clock).toHaveText(/^\d+\.00 \| /);
    await shot(scouter, "scouting-screen");
  });

  await test.step("with no connection, the match is shown as a QR code", async () => {
    await context.setOffline(true);
    // The clock run out, and the hold after it ("Match Complete") over.
    await scouter.clock.fastForward("03:00");
    await scouter.clock.runFor(5_000);
    await expect(screen(scouter).clock).toHaveText("Submit Match");
    await screen(scouter).clock.click();
    const code = scouter.getByTestId("match-qr");
    await expect(code.locator("svg")).toBeVisible();
    // The code holds the match's random id and the event's, so it differs on every run. The
    // screenshot shows a code of a fixed text in its place; the rest of the sheet is the page's.
    const fixed = await qrSvg("SPOT USAGE GUIDE");
    await code.evaluate((element, svg) => (element.innerHTML = svg), fixed);
    await shot(scouter, "qr-code");
    await scouter.getByRole("button", { name: "Tap to dismiss" }).click();
    await context.setOffline(false);
    await expect(scouter.getByTestId("unsent")).toHaveCount(0);
  });

  await test.step("the admin opens the match's record on the edit page", async () => {
    await admin.goto("/admin/edit");
    await expect(admin.getByTestId("record-count")).toHaveText(
      "1 record at 2026mnwi_practice, newest first.",
    );
    const record = admin.getByRole("list", { name: "Records" }).getByRole("listitem").first();
    await record.getByText(/\d+ actions/).click();
    await expect(record.getByRole("list", { name: "Count of each action" })).toBeVisible();
    await shot(admin, "edit-data");
  });

  await test.step("a reader opens a team, and compares the teams", async () => {
    await admin.setViewportSize({ width: 1280, height: 900 });
    await admin.goto("/analysis?event=2025ilch_official&team=3061");
    await expect(admin.getByRole("heading", { name: /^Team 3061/ })).toBeVisible();
    await chartsDrawn(admin);
    await shot(admin, "team-view");
    await admin.goto("/analysis?event=2025ilch_official&view=compare");
    await expect(admin.getByRole("heading", { name: "Compare Team Scores" })).toBeVisible();
    await chartsDrawn(admin);
    await shot(admin, "compare-team-scores");
  });

  await context.close();
});
