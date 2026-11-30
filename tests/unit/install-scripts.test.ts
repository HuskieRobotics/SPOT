/**
 * Install scripts (README.md, "Install scripts"): every package in the lockfile that runs a script
 * as npm installs it has a decision in `allowScripts`. npm 11 only warns about one without; npm 12
 * will not run its script at all, so a new dependency's script is decided when it arrives.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => JSON.parse(readFileSync(join(process.cwd(), file), "utf8"));

describe("install scripts", () => {
  it("every dependency with an install script is approved or denied in allowScripts", () => {
    const lock = read("package-lock.json") as {
      packages: Record<string, { hasInstallScript?: boolean }>;
    };
    const allow = (read("package.json") as { allowScripts?: Record<string, boolean> }).allowScripts;
    expect(allow).toBeDefined();
    const withScripts = Object.entries(lock.packages)
      .filter(([, p]) => p.hasInstallScript)
      .map(([path]) => path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length));
    expect(withScripts.length).toBeGreaterThan(0);
    for (const name of withScripts) expect(allow, name).toHaveProperty([name]);
  });

  it("the tests' MongoDB is never downloaded as SPOT installs, on a server or in Cloud Run", () => {
    expect(read("package.json").allowScripts["mongodb-memory-server"]).toBe(false);
  });
});
