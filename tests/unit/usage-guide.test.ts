/**
 * #445: the Usage Guide (docs/usage-guide/) says what SPOT shows. "Done when … each name it gives
 * a control is the one on the page."
 *
 * The guide writes in bold exactly what SPOT shows: a button, a heading or a message. Each bold
 * phrase must be in SPOT's own text, in the pages' code or the season's button labels, so a
 * renamed button fails here until the guide is changed with it. Its links lead somewhere, and its
 * pictures are the ones tests/e2e/usage-guide.spec.ts takes and compares (README.md,
 * "Screenshots").
 */
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { brokenLinks, localLinks, plain, read, spotText } from "./docs";

const root = process.cwd();
const dir = join(root, "docs", "usage-guide");
const pages = readdirSync(dir).filter((f) => f.endsWith(".md"));

/** Bold that is not SPOT's text, and why. */
const NOT_SPOT = new Set([
  "bold", // "Words in **bold** are exactly what SPOT shows", on the start page
]);

describe("#445: the Usage Guide names what SPOT shows", () => {
  it.each(pages)("%s: every phrase in bold is SPOT's text", (page) => {
    const bold = [...read(join(dir, page)).matchAll(/\*\*([^*]+)\*\*/g)].map((m) => plain(m[1]));
    const missing = bold.filter((b) => !NOT_SPOT.has(b) && !spotText().includes(b));
    expect(missing).toEqual([]);
  });
});

describe("#445: the Usage Guide's links lead somewhere", () => {
  it.each(pages)("%s", (page) => {
    const file = join(dir, page);
    const links = localLinks(file).filter((l) => !l.startsWith("images/"));
    expect(brokenLinks(file, links)).toEqual([]);
  });

  it("the start page lists every chapter", () => {
    const start = read(join(dir, "README.md"));
    for (const page of pages.filter((p) => p !== "README.md")) {
      expect(start).toContain(`](${page})`);
    }
  });

  it("its pictures are the screenshots the browser test takes and compares, each used", () => {
    const spec = read(join(root, "tests", "e2e", "usage-guide.spec.ts"));
    const taken = new Set([...spec.matchAll(/shot\(\s*\w+,\s*"([\w-]+)"/g)].map((m) => m[1]));
    const shown = new Set(
      pages.flatMap((p) =>
        localLinks(join(dir, p))
          .filter((l) => l.startsWith("images/"))
          .map((l) => l.replace(/^images\/(.+)\.png$/, "$1")),
      ),
    );
    expect(taken.size).toBeGreaterThan(5);
    expect([...shown].sort()).toEqual([...taken].sort());
    // No picture left over from a screenshot the test no longer takes.
    const images = join(dir, "images");
    const kept = existsSync(images) ? readdirSync(images).map((f) => f.replace(/\.png$/, "")) : [];
    expect(kept.filter((name) => !taken.has(name))).toEqual([]);
  });
});
