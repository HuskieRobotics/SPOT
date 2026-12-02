import { expect, test } from "@playwright/test";
import { expectAccessible } from "./axe";
import { E2E_JOIN_CODE } from "./fixtures";
import { expectNoSidewaysScroll, expectNoZoomOnFocus } from "./phone";

const FEEDBACK = "https://github.com/HuskieRobotics/SPOT/issues";

// #356, #359: signing in on a scouting device (SEC-2, SEC-3b, SEC-6, SEC-7, RT-26, OF-1). Each test
// runs in its own browser context, so it starts as a device that has never been used. Other tests
// add scouters to the shared roster, so these look for the seeded names rather than count them.
// A signed-in device holds its scouter's session, so each project signs in a different scouter:
// two devices with the same scouter would sign each other out (SEC-6).

test("SEC-3b, SEC-7, RT-26, SC-3, NF-9: the QR link fills in the join code; pick a name; a reload keeps it; the menu", async ({
  page,
}) => {
  const [search, name] = (
    {
      "mobile-chromium": ["ri", "Alex Rivera"],
      "desktop-chromium": ["lee", "Jordan Lee"],
      "webkit-phone": ["singh", "Maya Singh"],
    } as Record<string, [string, string]>
  )[test.info().project.name];
  // The old sign-in page's link still works, and the code leaves the address bar.
  await page.goto(`/sign-in?join=${E2E_JOIN_CODE.toLowerCase()}`);
  await expect(page.getByRole("heading", { name: "Sign in to scout" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  const roster = page.getByRole("list", { name: "Roster" });
  await expect(roster.getByRole("button", { name: "Zoe Park" })).toBeVisible();

  await page.getByLabel("Find your name").fill(search);
  await expect(roster.getByRole("button")).toHaveText([name]);
  await roster.getByRole("button", { name }).click();
  await expect(page.getByText(`Signed in as ${name}`)).toBeVisible();

  await page.reload();
  await expect(page.getByText(`Signed in as ${name}`)).toBeVisible();
  // NF-9 (#444): the waiting page passes axe's WCAG 2.2 AA rules (tests/e2e/accessibility.spec.ts).
  await expectAccessible(page, "the waiting page");

  // SC-3: the menu. Dark mode is kept on the device; the other pages open in a new tab.
  const menu = page.getByRole("navigation", { name: "Settings" });
  await page.getByRole("button", { name: "Menu" }).click();
  await menu.getByRole("button", { name: "Dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.getByText(`Signed in as ${name}`)).toBeVisible();
  await expectAccessible(page, "the waiting page, dark");
  await page.getByRole("button", { name: "Menu" }).click();
  await menu.getByRole("button", { name: "Light mode" }).click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  // The menu stays open after changing the theme.
  for (const [link, href] of [
    ["Analysis", "/analysis"],
    ["Admin", "/admin"],
    ["Give feedback", FEEDBACK],
  ])
    await expect(menu.getByRole("link", { name: link })).toHaveAttribute("href", href);
  for (const item of ["Reload", "Change join code", "Reset app data"])
    await expect(menu.getByRole("button", { name: item })).toBeVisible();

  await menu.getByRole("button", { name: "Sign out" }).click();
  await expect(roster.getByRole("button", { name: "Zoe Park" })).toBeVisible();
});

test("SEC-2, NF-1: a typed join code works, and a wrong one is refused with a message", async ({
  page,
}) => {
  await page.goto("/");
  const code = page.getByLabel("Join code");
  await expectNoZoomOnFocus(page);
  await code.fill("WRONG1");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("status")).toContainText("join code is wrong");
  await code.fill(E2E_JOIN_CODE.toLowerCase());
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByRole("list", { name: "Roster" }).getByRole("button", { name: "Zoe Park" }),
  ).toBeVisible();
});

test("OF-1, SEC-7: offline, a scouter adds themselves; the next connection adds them to the roster", async ({
  page,
  context,
}) => {
  test.skip(test.info().project.name !== "desktop-chromium", "adds to the shared roster");
  await page.goto(`/?join=${E2E_JOIN_CODE}`);
  await expect(
    page.getByRole("list", { name: "Roster" }).getByRole("button", { name: "Zoe Park" }),
  ).toBeVisible();

  await context.setOffline(true);
  await page.getByRole("button", { name: "I'm not on the list" }).click();
  await page.getByLabel("Student ID").fill("700099");
  await page.getByLabel("Full name").fill("Sam  Offline");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Signed in as Sam Offline")).toBeVisible();
  await expect(page.getByRole("status")).toContainText("No connection");

  await context.setOffline(false);
  await expect(page.getByTestId("connection")).toHaveText("Connected");
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  const roster = page.getByRole("list", { name: "Roster" });
  await expect(roster.getByRole("button", { name: "Sam Offline", exact: true })).toBeVisible();
  await expect(roster.getByText("(added here)")).toHaveCount(0);
});

test("BL-43: held upright, the landing page and each step of signing in fit the screen", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "a phone held upright");
  await page.goto("/");
  const code = page.getByLabel("Join code");
  await expect(code).toBeVisible();
  await expectNoSidewaysScroll(page);
  await code.fill(E2E_JOIN_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("Find your name")).toBeVisible();
  await expectNoSidewaysScroll(page);
  await page.getByRole("button", { name: "I'm not on the list" }).click();
  await expect(page.getByLabel("Student ID")).toBeVisible();
  await expectNoSidewaysScroll(page);
});
