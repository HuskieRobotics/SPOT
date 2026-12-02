/**
 * #446: the Quickstart (docs/quickstart.md) leads somewhere at every step. It links to the
 * recipes and guides rather than repeating them, so what it can get wrong is a link, a command, a
 * file, or the name of a control on SPOT's pages: each is checked here.
 */
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { brokenLinks, read, spotText } from "./docs";

const root = process.cwd();
const page = join(root, "docs", "quickstart.md");
const quickstart = read(page);

describe("#446: the Quickstart", () => {
  it("its links lead somewhere", () => {
    expect(brokenLinks(page)).toEqual([]);
  });

  it("every npm command it gives is one of SPOT's scripts", () => {
    const scripts = JSON.parse(read(join(root, "package.json"))).scripts as Record<string, string>;
    const named = [...quickstart.matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1]);
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((s) => !(s in scripts))).toEqual([]);
  });

  it("every file or folder it names in the repository exists", () => {
    const paths = [...quickstart.matchAll(/`((?:config|deploy|docs|src|tests)\/[^`]*)`/g)].map(
      (m) => m[1],
    );
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.filter((p) => !existsSync(join(root, p)))).toEqual([]);
  });

  // Step 6, the first event: the controls it names on SPOT's pages, as the pages name them.
  it.each([
    "New event",
    "TBA event key",
    "Label",
    "Create and make active",
    "I'm not on the list",
    "First match",
    "Start match",
    "Analysis",
    "Download a backup",
  ])("names %s as SPOT does", (control) => {
    expect(quickstart).toContain(`**${control}**`);
    expect(spotText()).toContain(control);
  });

  it("the README and the deployment page link to it", () => {
    expect(read(join(root, "README.md"))).toContain("](docs/quickstart.md)");
    expect(read(join(root, "deploy", "README.md"))).toContain("](../docs/quickstart.md)");
  });
});
