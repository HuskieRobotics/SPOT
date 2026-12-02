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
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = process.cwd();
const dir = join(root, "docs", "usage-guide");
const pages = readdirSync(dir).filter((f) => f.endsWith(".md"));
const read = (file: string) => readFileSync(file, "utf8");

/** Every file under `folder` whose name passes `keep`. */
function files(folder: string, keep: (name: string) => boolean): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return files(path, keep);
    return keep(name) ? [path] : [];
  });
}

/** Text as a reader sees it: entities and curly quotes read, runs of spaces made one. */
const plain = (text: string) =>
  text
    .replace(/&apos;|&rsquo;|&lsquo;|’|‘/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;|“|”/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");

/**
 * SPOT's own words: the pages' code without its comments, and the button labels of every season's
 * match-scouting.json.
 */
const spot = plain(
  [
    ...files(join(root, "src"), (n) => /\.tsx?$/.test(n)).map((f) =>
      read(f)
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/.*$/gm, "$1"),
    ),
    ...files(join(root, "config"), (n) => n === "match-scouting.json")
      .filter((f) => !relative(root, f).startsWith(join("config", "v1")))
      .map(read),
  ].join("\n"),
);

/** Bold that is not SPOT's text, and why. */
const NOT_SPOT = new Set([
  "bold", // "Words in **bold** are exactly what SPOT shows", on the start page
]);

describe("#445: the Usage Guide names what SPOT shows", () => {
  it.each(pages)("%s: every phrase in bold is SPOT's text", (page) => {
    const bold = [...read(join(dir, page)).matchAll(/\*\*([^*]+)\*\*/g)].map((m) => plain(m[1]));
    const missing = bold.filter((b) => !NOT_SPOT.has(b) && !spot.includes(b));
    expect(missing).toEqual([]);
  });
});

describe("#445: the Usage Guide's links lead somewhere", () => {
  /** GitHub's heading anchors: lower case, punctuation dropped, spaces to hyphens. */
  const slug = (heading: string) =>
    heading
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9 _-]/g, "")
      .replace(/ /g, "-");
  const anchors = (file: string) =>
    new Set(
      read(file)
        .split("\n")
        .filter((l) => /^#{1,6} /.test(l))
        .map((l) => slug(l.replace(/^#+ /, ""))),
    );
  const links = (page: string) => {
    const source = read(join(dir, page));
    return [
      ...[...source.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]),
      ...[...source.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]),
    ].filter((l) => !/^https?:/.test(l));
  };

  it.each(pages)("%s", (page) => {
    for (const link of links(page).filter((l) => !l.startsWith("images/"))) {
      const [file, anchor] = link.split("#");
      const target = file ? resolve(dir, file) : join(dir, page);
      expect([link, existsSync(target)]).toEqual([link, true]);
      if (anchor) expect([link, anchors(target).has(anchor)]).toEqual([link, true]);
    }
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
        links(p)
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
