/**
 * NF-14 (#441): what keeps SPOT's dependencies current and free of known advisories. The audit
 * itself needs the network, so it runs in `.github/workflows/audit.yml`, not here; these keep its
 * settings and Dependabot's from changing by mistake.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const pkg = JSON.parse(read("package.json")) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

/** `16.4.6` as [16, 4, 6]; a range's first version. */
const parts = (version: string) =>
  version
    .replace(/^[^\d]*/, "")
    .split(".")
    .map(Number);
const atLeast = (version: string, floor: string) => {
  const [a, b] = [parts(version), parts(floor)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

describe("NF-14: dependencies kept current", () => {
  it("Next is 16.4.6 or later, which fixes the image optimizer's critical advisories", () => {
    expect(atLeast(pkg.dependencies.next, "16.4.6")).toBe(true);
    // eslint-config-next moves with Next.
    expect(pkg.devDependencies["eslint-config-next"]).toBe(pkg.dependencies.next);
  });

  it("Dependabot updates v6 every week: npm and GitHub Actions, minor and patch in one PR", () => {
    const config = read(".github/dependabot.yml");
    const updates = config.split(/^ {2}- package-ecosystem: /m).slice(1);
    expect(updates.map((u) => u.split("\n")[0])).toEqual(["npm", "github-actions"]);
    for (const update of updates) {
      expect(update).toMatch(/^ {4}target-branch: v6$/m);
      expect(update).toMatch(/^ {6}interval: weekly$/m);
      expect(update).toMatch(/update-types: \[minor, patch\]/);
      expect(update).toMatch(/labels: \[v6, dependencies\]/);
    }
  });

  it("the audit runs every week and by hand on v6, failing on a high or critical advisory", () => {
    const workflow = read(".github/workflows/audit.yml");
    expect(workflow).toMatch(/^ {2}schedule:\n {4}- cron: "[^"]+"/m);
    expect(workflow).toMatch(/^ {2}workflow_dispatch:$/m);
    expect(workflow).toMatch(/^ {10}ref: v6$/m);
    expect(workflow).toMatch(/run: npm audit --omit=dev --audit-level=high$/m);
    // Not on pull requests: an advisory published while a PR is open doesn't mark it red.
    expect(workflow).not.toMatch(/pull_request/);
    expect(read(".github/workflows/ci.yml")).not.toMatch(/npm audit(?! --no)/);
  });
});
