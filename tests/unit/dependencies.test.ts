/**
 * NF-14 (#441): what keeps SPOT's dependencies current and free of known advisories. The audit
 * itself needs the network, so it runs in `.github/workflows/audit.yml`, not here; these keep its
 * settings and Dependabot's from changing by mistake.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const pkg = JSON.parse(read("package.json")) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  overrides?: Record<string, unknown>;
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

  it("every package's peer dependencies are met, so a major update a plugin doesn't accept yet fails here", () => {
    // npm installs such an update with warnings only: ESLint 10 (#461) was outside the range of
    // eslint-config-next's plugins (import, jsx-a11y, react), and only `npm ls` says so.
    const ls = spawnSync("npm ls --all --json", { shell: true, encoding: "utf8" });
    const problems = ((JSON.parse(ls.stdout) as { problems?: string[] }).problems ?? []).filter(
      (p) => p.startsWith("invalid:"),
    );
    expect(
      problems,
      "Run `npm ci`. If it still fails, a package needs a version of another that isn't installed " +
        '(README.md, "Dependency updates").',
    ).toEqual([]);
  }, 30_000);

  it("ESLint still runs the rules of the plugins package.json's overrides let run on a newer ESLint", async () => {
    // eslint-config-next's import, jsx-a11y and react plugins don't list ESLint 10 yet, though they
    // work on it; `overrides` tells npm so, which also hides it from `npm ls`. This lints code that
    // breaks a rule of each, so an ESLint they truly can't run on fails here.
    const { ESLint } = await import("eslint");
    const eslint = new ESLint();
    const jsx = `export function Probe({ items }: { items: string[] }) {
  return <div>{items.map((i) => <img src={i} />)}</div>;
}
`;
    const results = [
      ...(await eslint.lintText(jsx, { filePath: "src/lint-probe.tsx" })),
      ...(await eslint.lintText("export default { a: 1 };\n", { filePath: "src/lint-probe.ts" })),
    ];
    const rules = results.flatMap((r) => r.messages.map((m) => m.ruleId ?? m.message));
    expect(rules).toEqual(
      expect.arrayContaining([
        "jsx-a11y/alt-text",
        "react/jsx-key",
        "import/no-anonymous-default-export",
      ]),
    );
    const plugins = Object.keys(pkg.overrides ?? {}).sort();
    expect(plugins).toEqual([
      "eslint-plugin-import",
      "eslint-plugin-jsx-a11y",
      "eslint-plugin-react",
    ]);
  }, 60_000);

  it("Next's own upgrade reminders are off: Dependabot and the audit bring each update for review", async () => {
    // On, they stop `next dev` and `next build` (update.sh's too) to offer an upgrade, and stop a
    // coding agent's build (#481).
    const { default: config } = await import("../../next.config");
    expect(config.experimental?.agentUpgrade).toBe(false);
  });

  it("AGENTS.md is what this Next's `next dev` writes, so a first `npm run dev` changes nothing", async () => {
    // CI never runs `next dev`, which rewrites Next's block in AGENTS.md; Next 16.5 changed it
    // (#481). This does what `next dev` does with SPOT's next.config to a copy of the file.
    const agents = await import("next/dist/server/lib/generate-agent-files");
    const dir = mkdtempSync(join(tmpdir(), "spot-agents-"));
    try {
      copyFileSync("AGENTS.md", join(dir, "AGENTS.md"));
      agents.writeAgentFiles(dir);
      agents.removeAgentUpgradeFiles(dir);
      agents.removeAgentFeedbackFiles(dir);
      expect(
        read(join(dir, "AGENTS.md")),
        'Run `npm run dev` once and commit AGENTS.md (README.md, "Dependency updates").',
      ).toBe(read("AGENTS.md"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
