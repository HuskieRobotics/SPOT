/**
 * What the tests of the guides share (#445, #446): following a page's links, and SPOT's own
 * words, to check that a guide names what SPOT shows.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = process.cwd();
export const read = (file: string) => readFileSync(file, "utf8");

/** Every file under `folder` whose name passes `keep`. */
export function files(folder: string, keep: (name: string) => boolean): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return files(path, keep);
    return keep(name) ? [path] : [];
  });
}

/** Text as a reader sees it: entities and curly quotes read, runs of spaces made one. */
export const plain = (text: string) =>
  text
    .replace(/&apos;|&rsquo;|&lsquo;|’|‘/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;|“|”/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");

let words: string | undefined;

/**
 * SPOT's own words: the pages' code without its comments, and the button labels of every season's
 * match-scouting.json.
 */
export function spotText(): string {
  words ??= plain(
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
  return words;
}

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

/** A Markdown page's links and pictures within the repository, as written. */
export function localLinks(page: string): string[] {
  const source = read(page);
  return [
    ...[...source.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]),
    ...[...source.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]),
  ].filter((l) => !/^https?:/.test(l));
}

/** Each of the page's links that leads nowhere: no such file, or no such heading in it. */
export function brokenLinks(page: string, links = localLinks(page)): string[] {
  return links.filter((link) => {
    const [file, anchor] = link.split("#");
    const target = file ? resolve(dirname(page), file) : page;
    if (!existsSync(target)) return true;
    if (!anchor) return false;
    return statSync(target).isDirectory() || !anchors(target).has(anchor);
  });
}
