/**
 * #330: document 23 records each phase's audit. These checks keep its tables true as the code
 * moves: every requirement it lists is defined in the spec, every oracle rule it names exists, and
 * a requirement it marks as tested is named in a test of the file it points at. A row may list
 * several requirements ("AN-1, AN-2", "AD-10 to AD-15"), and a test may name a range; each
 * requirement counts on its own (#418).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const statusDoc = readFileSync(join(root, "docs/spec/23-requirement-status.md"), "utf8");
const specText = ["docs/spec", "docs/adr"]
  .flatMap((dir) =>
    readdirSync(join(root, dir))
      .filter((f) => f.endsWith(".md") && !f.startsWith("23-"))
      .map((f) => readFileSync(join(root, dir, f), "utf8")),
  )
  .join("\n");
const rules = new Set(
  (
    JSON.parse(readFileSync(join(root, "tools/oracle/divergences.json"), "utf8")) as {
      rules: { id: string }[];
    }
  ).rules.map((r) => r.id),
);
/** A file a row's "Where" names: `edit-page` is a unit test, `scanner.spec.ts` a browser test. */
function testFile(name: string): string | null {
  const path = /^[a-z0-9-]+$/.test(name)
    ? join(root, "tests/unit", `${name}.test.ts`)
    : /^(tests\/e2e\/)?[a-z0-9-]+\.spec\.ts$/.test(name)
      ? join(root, "tests/e2e", name.replace(/^tests\/e2e\//, ""))
      : null;
  return path && existsSync(path) ? path : null;
}

interface Row {
  id: string;
  status: string;
  where: string;
}

/** The rows of every table under "## Phase 1", whose first column is a requirement. */
function rows(): Row[] {
  const out: Row[] = [];
  for (const line of statusDoc.split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    if (cells.length !== 5 || cells[1] === "Id" || /^-+$/.test(cells[1])) continue;
    out.push({ id: cells[1], status: cells[2], where: cells[3] });
  }
  return out;
}

const ID = /^[A-Z]{1,4}-\d+[a-z]?$/;
const single = rows().filter((r) => ID.test(r.id));
const defined = (id: string) => new RegExp(`\\b${id}\\b`).test(specText);

/** "AD-10 to AD-13" is AD-10, AD-11, AD-12 and AD-13; "DM-15d to DM-15f" is d, e and f. */
function range(from: string, to: string): string[] {
  const [a, b] = [from, to].map((id) => /^([A-Z]{1,4})-(\d+)([a-z]?)$/.exec(id)!);
  if (a[1] !== b[1]) return [from, to];
  if (a[2] === b[2]) {
    const letters = [];
    for (let c = (a[3] || "a").charCodeAt(0); c <= b[3].charCodeAt(0); c++)
      letters.push(`${a[1]}-${a[2]}${String.fromCharCode(c)}`);
    return a[3] ? letters : [from, ...letters];
  }
  const ids = [from];
  for (let n = Number(a[2]) + 1; n <= Number(b[2]); n++) ids.push(`${a[1]}-${n}`);
  return b[3] ? [...ids, to] : ids;
}

/** Every requirement a text names, a range counting as each requirement in it. */
function named(text: string): Set<string> {
  const pattern = /\b([A-Z]{1,4}-\d+[a-z]?)(?:\s+to\s+([A-Z]{1,4}-\d+[a-z]?))?\b/g;
  return new Set([...text.matchAll(pattern)].flatMap((m) => (m[2] ? range(m[1], m[2]) : [m[1]])));
}

describe("#330: document 23, the requirement status", () => {
  it("has rows to check", () => {
    expect(single.length).toBeGreaterThan(80);
  });

  it("lists only requirements the spec defines", () => {
    const ids = rows().flatMap((r) => r.id.split(/,\s*|\s+to\s+/).filter((p) => ID.test(p)));
    const undefinedIds = ids.filter((id) => !new RegExp(`\\b${id}\\b`).test(specText));
    expect(undefinedIds).toEqual([]);
  });

  it("names oracle rules that exist", () => {
    const named = [...statusDoc.matchAll(/rules? ((?:`[^`]+`(?:, | and )?)+)/g)].flatMap((m) =>
      [...m[1].matchAll(/`([^`]+)`/g)].map((n) => n[1]),
    );
    expect(named.length).toBeGreaterThan(10);
    expect(named.filter((n) => !rules.has(n))).toEqual([]);
  });

  it("names each tested requirement in a test of the file it points at", () => {
    const missing: string[] = [];
    for (const row of rows()) {
      if (!["Done", "Divergence"].includes(row.status) || /"/.test(row.where)) continue;
      const files = [...row.where.matchAll(/`([^`]+)`/g)]
        .map((m) => testFile(m[1]))
        .filter((f): f is string => f !== null);
      if (files.length === 0) continue;
      const tested = named(files.map((f) => readFileSync(f, "utf8")).join("\n"));
      for (const id of [...named(row.id)].filter(defined))
        if (!tested.has(id)) missing.push(`${id}: ${row.where}`);
    }
    expect(missing).toEqual([]);
  });

  // #448: the other direction. A requirement a test is named after has a row, so a phase's
  // audit can't miss what its tests check. Nine had none when this was added.
  it("has a row for each requirement a test is named after", () => {
    const listed = new Set(rows().flatMap((r) => [...named(r.id)]));
    const tests = [
      ...readdirSync(join(root, "tests/unit"))
        .filter((f) => f.endsWith(".test.ts"))
        .map((f) => join(root, "tests/unit", f)),
      ...readdirSync(join(root, "tests/e2e"))
        .filter((f) => f.endsWith(".spec.ts"))
        .map((f) => join(root, "tests/e2e", f)),
    ];
    const title =
      /\b(?:describe|it|test)(?:\.each\([\s\S]*?\))?\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
    const unlisted = new Set<string>();
    for (const file of tests)
      for (const m of readFileSync(file, "utf8").matchAll(title))
        for (const id of named(m[2])) if (defined(id) && !listed.has(id)) unlisted.add(id);
    expect([...unlisted].sort()).toEqual([]);
  });

  it("reads a range as each requirement in it", () => {
    expect([...named("AD-10 to AD-13, SEC-5a")]).toEqual([
      "AD-10",
      "AD-11",
      "AD-12",
      "AD-13",
      "SEC-5a",
    ]);
    expect([...named("AN-19 to AN-21a")]).toEqual(["AN-19", "AN-20", "AN-21", "AN-21a"]);
    expect([...named("DM-15d to DM-15f")]).toEqual(["DM-15d", "DM-15e", "DM-15f"]);
  });
});
