import { expect, test, type Page } from "@playwright/test";
import { expectAccessible, settled, useTheme } from "./axe";
import { E2E_ADMIN_PASSWORD, E2E_JOIN_CODE } from "./fixtures";
import { turn } from "./phone";

// NF-9, BL-7 (#444): every page passes axe's WCAG 2.2 A and AA rules, in light and dark mode, on a
// phone and a desktop (playwright.config.ts). The waiting page is checked where a scouter signs in
// (sign-in.spec.ts). Each test only reads, so it runs beside the others.

const signInAdmin = async (page: Page) =>
  expect(
    (
      await page.request.post("/api/admin/session", { data: { password: E2E_ADMIN_PASSWORD } })
    ).status(),
  ).toBe(204);

const ADMIN_PAGES = [
  "/admin",
  "/admin/edit",
  "/admin/schedule",
  "/admin/scanner",
  "/admin/settings",
];

/** The analysis views, on the oracle's events: 2025 has data for every view (#383, #389). */
const ANALYSIS = [
  "/analysis?event=2025ilch_official",
  "/analysis?event=2025ilch_official&team=3061",
  "/analysis?event=2026mnwi_official&view=compare",
  "/analysis?event=2026mnwi_official&view=filter",
  "/analysis?event=2025ilch_official&view=simulate",
  "/analysis?event=2025ilch_official&view=pick",
];

for (const theme of ["light", "dark"] as const) {
  test.describe(`${theme} mode`, () => {
    test.beforeEach(({ page }) => useTheme(page, theme));

    test(`NF-9, BL-7: signing in to scout, and the menu (${theme})`, async ({ page }) => {
      await page.goto("/");
      await expect(page.getByLabel("Join code")).toBeVisible();
      await expectAccessible(page, "the join code");

      await page.goto(`/sign-in?join=${E2E_JOIN_CODE}`);
      await expect(page.getByRole("heading", { name: "Sign in to scout" })).toBeVisible();
      await expectAccessible(page, "the roster");
      await page.getByRole("button", { name: "Menu" }).click();
      await expect(page.getByRole("navigation", { name: "Settings" })).toBeVisible();
      await expectAccessible(page, "the settings menu");
    });

    // The scouting screen as a scouter sees it (the preview draws the same grid), held sideways
    // (BL-43): before the match, and with each period's buttons. Most of its buttons are
    // disabled until the match starts, and axe checks only what can be pressed.
    for (const season of ["2026", "2025"])
      test(`NF-9, BL-7, SC-14: the scouting screen through a ${season} match (${theme})`, async ({
        page,
      }) => {
        await turn(page, "sideways");
        await page.goto(season === "2026" ? "/scouting-preview" : `/scouting-preview?season=2025`);
        const screen = page.getByRole("region", { name: "Scouting screen" });
        const clock = screen.locator('[data-button="startGame"]');
        await expect(clock).toHaveText(/^Start/);
        await expectAccessible(page, "before the match");
        await clock.click();
        await expect(clock).toContainText("| Auto");
        await expectAccessible(page, "autonomous");
        await page.getByRole("button", { name: "Skip to next period" }).click();
        await expect(clock).not.toContainText("| Auto");
        await expectAccessible(page, "after autonomous");
      });

    test(`NF-9, BL-7: the admin's pages (${theme})`, async ({ page }) => {
      await page.goto("/admin/sign-in");
      await expect(page.getByLabel("Admin password")).toBeVisible();
      await expectAccessible(page, "admin sign-in");

      await signInAdmin(page);
      for (const path of ADMIN_PAGES) {
        await page.goto(path);
        await settled(page);
        await expectAccessible(page, path);
      }
    });

    test(`NF-9, BL-7, AN-1: the analysis pages (${theme})`, async ({ page }) => {
      const phone = test.info().project.name === "mobile-chromium";
      for (const path of ANALYSIS) {
        await page.goto(path);
        await settled(page);
        await expectAccessible(page, path);
      }
      // On a phone the team list is behind Teams.
      if (phone) {
        await page.getByRole("button", { name: "Teams" }).click();
        await expect(page.getByRole("list", { name: "Teams" })).toBeVisible();
        await expectAccessible(page, "the team list");
      }
    });
  });
}

// NF-9 (#444): the admin and analysis pages work from a keyboard. Each Tab stop is drawn on the
// screen and shows where focus is (WCAG 2.4.7, 2.4.11); and an admin can find a team and change
// the view with keys alone. Phones have no Tab key, so this runs on the desktop.

/** Tab until `target` has focus, as a keyboard user would. */
async function tabTo(page: Page, target: ReturnType<Page["locator"]>, most = 150) {
  for (let i = 0; i < most; i++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
  }
  throw new Error(`Tab never reached ${target}`);
}

test("NF-9: every Tab stop on the admin and analysis pages is drawn, with focus shown", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "desktop-chromium", "A keyboard is a desktop's.");
  await signInAdmin(page);
  for (const path of [...ADMIN_PAGES, ...ANALYSIS]) {
    await page.goto(path);
    await settled(page);
    const stops: string[] = [];
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press("Tab");
      const stop = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const ring =
          (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) ||
          style.boxShadow !== "none";
        const name = (el.getAttribute("aria-label") ?? el.textContent ?? el.tagName).trim();
        return {
          name: `${el.tagName.toLowerCase()} "${name.slice(0, 40)}"`,
          drawn: box.width > 0 && box.height > 0,
          inView: box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth,
          ring,
        };
      });
      if (!stop) break; // past the last stop
      if (stops.includes(stop.name) && stops[0] === stop.name) break; // around again
      stops.push(stop.name);
      expect(stop, `${path}: Tab stop ${i + 1}, ${stop.name}`).toEqual({
        name: stop.name,
        drawn: true,
        inView: true,
        ring: true,
      });
    }
    expect(stops.length, `${path} has Tab stops`).toBeGreaterThan(3);
  }
});

test("NF-9, AN-1, AN-13: an admin finds a team and changes the view from the keyboard", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "desktop-chromium", "A keyboard is a desktop's.");
  await page.goto("/analysis?event=2025ilch_official");
  await settled(page);
  const views = page.getByRole("navigation", { name: "Views" });

  await tabTo(page, page.getByLabel("Find a team"));
  await page.keyboard.type("3061");
  await tabTo(page, page.getByRole("list", { name: "Teams" }).getByRole("button").first());
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/&team=3061$/);

  await tabTo(page, views.getByRole("button", { name: "Compare Team Scores" }));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/view=compare$/);
  await expect(page.getByRole("heading", { name: "Compare Team Scores" })).toBeVisible();
});
