import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * NF-1: what the browser tests need to see a page as a phone shows it.
 *
 * An iPhone held sideways keeps parts of its screen for itself: its camera cut-out (the Dynamic
 * Island) and its rounded corners at the sides, and its home bar at the bottom. The page reads
 * how far each reaches as `env(safe-area-inset-*)`; Chromium can be told to report an iPhone's.
 */
export const IPHONE_SIDEWAYS = { top: 0, right: 62, bottom: 21, left: 62 };
const NONE = { top: 0, right: 0, bottom: 0, left: 0 };

type Insets = typeof IPHONE_SIDEWAYS;

/**
 * Report a phone's insets to the page, as an iPhone held sideways does, and return them. Only
 * Chromium can be told to (WebKit's browser tests report none, #443), so elsewhere the page keeps
 * its own, none, and the elements are checked against those.
 */
export async function useInsets(page: Page, insets: Insets = IPHONE_SIDEWAYS): Promise<Insets> {
  if (page.context().browser()?.browserType().name() !== "chromium") return NONE;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
  return insets;
}

/** Each element is on the screen and clear of the phone's own parts of it. */
export async function expectClearOfInsets(page: Page, elements: Locator, insets: Insets) {
  const screen = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const all = await elements.all();
  expect(all.length).toBeGreaterThan(0);
  for (const element of all) {
    const box = await element.boundingBox();
    expect(box).not.toBeNull();
    const { x, y, width, height } = box!;
    const where = `${await element.evaluate((e) => e.outerHTML.slice(0, 80))} at ${JSON.stringify(box)}`;
    expect(x, where).toBeGreaterThanOrEqual(insets.left - 0.5);
    expect(y, where).toBeGreaterThanOrEqual(insets.top - 0.5);
    expect(x + width, where).toBeLessThanOrEqual(screen.width - insets.right + 0.5);
    expect(y + height, where).toBeLessThanOrEqual(screen.height - insets.bottom + 0.5);
  }
}

/**
 * SC-3, NF-1 (#471): a finger finds the control at the first try. It is at least 44 px wide and
 * 40 px tall, as Apple asks of a touch target, and nothing covers or cuts off any part of it: a
 * tap just inside each edge, and in the middle, reaches it. At 28 px, at the top edge of an
 * iPhone held sideways, the menu button took many tries to open.
 */
export async function expectEasyToTap(control: Locator) {
  const box = await control.boundingBox();
  expect(box).not.toBeNull();
  const where = `${await control.evaluate((e) => e.outerHTML.slice(0, 80))} at ${JSON.stringify(box)}`;
  expect(box!.width, where).toBeGreaterThanOrEqual(44);
  expect(box!.height, where).toBeGreaterThanOrEqual(40);
  const missed = await control.evaluate((e) => {
    const { left, right, top, bottom } = e.getBoundingClientRect();
    const [x, y] = [(left + right) / 2, (top + bottom) / 2];
    const points = [
      [x, y],
      [left + 2, y],
      [right - 2, y],
      [x, top + 2],
      [x, bottom - 2],
    ];
    return points
      .filter(([px, py]) => !e.contains(document.elementFromPoint(px, py)))
      .map(([px, py]) => `${Math.round(px)},${Math.round(py)}`);
  });
  expect(missed, `${where}: taps that miss it`).toEqual([]);
}

/**
 * No text box on the page is small enough for iOS to zoom in when it is focused: under 16px, it
 * does, and stays zoomed in, so the scouting screen that follows no longer fits. Only a touch
 * screen zooms, so with a mouse there is nothing to check.
 */
export async function expectNoZoomOnFocus(page: Page) {
  const shown = page.locator("input:visible, select:visible, textarea:visible");
  await expect(shown.first()).toBeVisible();
  const { touch, boxes } = await shown.evaluateAll((all: HTMLInputElement[]) => ({
    touch: matchMedia("(pointer: coarse)").matches,
    boxes: all
      .filter((b) => !["checkbox", "radio", "range", "button", "submit"].includes(b.type))
      .map((b) => ({
        box: b.id || b.getAttribute("aria-label") || b.outerHTML.slice(0, 80),
        size: parseFloat(getComputedStyle(b).fontSize),
      })),
  }));
  if (!touch) return;
  expect(boxes.length).toBeGreaterThan(0);
  expect(boxes.filter((b) => b.size < 16)).toEqual([]);
}

/** Turn the test's phone upright or sideways mid-test (BL-43): its own screen, either way up. */
export async function turn(page: Page, way: "upright" | "sideways") {
  const { width, height } = test.info().project.use.viewport!;
  const [short, long] = [Math.min(width, height), Math.max(width, height)];
  await page.setViewportSize(
    way === "upright" ? { width: short, height: long } : { width: long, height: short },
  );
}

/** BL-43: the page fits the screen's width, so nothing needs sideways scrolling. */
export async function expectNoSidewaysScroll(page: Page) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: window.innerWidth,
  }));
  expect(scroll, `the page is ${scroll}px wide on a ${width}px screen`).toBeLessThanOrEqual(width);
}
