import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/**
 * NF-9, BL-7 (#444): what axe finds on the page as it is now, by WCAG 2.2 A and AA's rules
 * (decided 2026-12-02). axe checks what is drawn, so a test opens the menus and panels it
 * should see, and takes the scouting screen through a match.
 */
export const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

export async function expectAccessible(page: Page, what: string) {
  // A control fading in (a button just enabled) would be measured half-drawn: let transitions end.
  // Endless animations, such as a loading pulse, never do, so they are left running.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
  const found = violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}, ${v.helpUrl.replace(/\?.*/, "")}\n` +
      v.nodes
        .slice(0, 5)
        .map((n) => `    ${n.target.join(" ")}: ${n.failureSummary?.split("\n").at(-1)?.trim()}`)
        .join("\n"),
  );
  const { pathname, search } = new URL(page.url());
  expect(found, `${what} (${pathname}${search})`).toEqual([]);
}

/** Light or dark, before the page loads: the layout reads it before the first paint (SC-3). */
export async function useTheme(page: Page, theme: "light" | "dark") {
  if (theme === "dark") await page.addInitScript(() => localStorage.setItem("spot.theme", "dark"));
}

/** The page has its heading, and nothing says it is still loading. */
export async function settled(page: Page) {
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /Loading/ })).toHaveCount(0);
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  // What arrives with the data is drawn after the heading: wait until no element has been added
  // or removed for 300 ms (at most 3 s). A ticking clock changes text only, so it doesn't count.
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const observer = new MutationObserver(() => {
          clearTimeout(quiet);
          quiet = setTimeout(finish, 300);
        });
        const finish = () => {
          observer.disconnect();
          clearTimeout(cap);
          done();
        };
        let quiet = setTimeout(finish, 300);
        const cap = setTimeout(finish, 3000);
        observer.observe(document.body, { childList: true, subtree: true });
      }),
  );
}
