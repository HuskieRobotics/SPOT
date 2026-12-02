import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { decodeBackup } from "../../src/backup/backup";
import { E2E_ADMIN_PASSWORD, E2E_TBA_KEY } from "./fixtures";

// #413, T-7 (the setup journey), ST-1, ST-8, R-32, SEC-4, TR-10: an admin opens settings and sees
// what is set and what answers. Secrets are set in the server's environment, never on the page,
// and no value is ever shown. A server with no database says so on every page.

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

test("#413 T-7, ST-8, SEC-4: an admin opens settings and sees what is set and what answers", async ({
  page,
}) => {
  await page.goto("/admin");
  await page.getByLabel("Admin password").fill(E2E_ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();

  const secrets = page.getByRole("region", { name: "Secrets" });
  for (const name of ["MONGODB_URI", "SPOT_ADMIN_PASSWORD", "TBA_API_KEY"])
    await expect(secrets.getByRole("listitem").filter({ hasText: name })).toContainText("Set");
  await expect(secrets).not.toContainText("Not set");

  // ST-8: the database and TBA answer (the test server's recorded TBA accepts its key).
  const connections = page.getByRole("region", { name: "Connections" });
  const database = connections.getByRole("listitem").filter({ hasText: "Database" });
  await expect(database).toContainText("OK");
  await expect(database).toContainText('SPOT keeps its data in "spot-e2e".');
  await expect(
    connections.getByRole("listitem").filter({ hasText: "The Blue Alliance" }),
  ).toContainText("TBA accepts the key. Its current season is 2026.");

  // TR-10: the active season has no errors; the kept 2025 season is listed with its own findings.
  const seasons = page.getByRole("region", { name: "Seasons" });
  await expect(seasons.getByTestId("season-active")).toContainText("The active season config/");
  await expect(seasons.getByTestId("season-active")).not.toContainText("Errors");
  await expect(seasons.getByTestId("season-2025")).toContainText("config/seasons/2025/");

  await expect(page.getByRole("region", { name: "Version" })).toContainText(version);

  // SEC-4: no secret's value anywhere on the page.
  const text = await page.locator("main").innerText();
  for (const secret of [E2E_ADMIN_PASSWORD, E2E_TBA_KEY, "mongodb://"])
    expect(text).not.toContain(secret);
});

test("#449 ST-15: an admin downloads a backup of the whole database", async ({ page }) => {
  await page.goto("/admin/settings");
  await page.getByLabel("Admin password").fill(E2E_ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  const panel = page.getByRole("region", { name: "Backup" });
  await expect(panel).toContainText("keep it out of shared folders");

  const download = page.waitForEvent("download");
  await panel.getByRole("button", { name: "Download a backup" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(
    /^spot-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.json\.gz$/,
  );
  await expect(panel.getByRole("status")).toHaveText(`Downloaded ${file.suggestedFilename()}.`);

  // The file npm run restore reads: the test server's events, with their records.
  const backup = decodeBackup(readFileSync((await file.path())!));
  expect(backup).toMatchObject({ format: "spot-backup", spot: version, database: "spot-e2e" });
  expect(backup.counts.events).toBeGreaterThan(0);
  expect(backup.counts.teamMatchPerformances).toBeGreaterThan(0);
});

test("#413 ST-1: every page says when the server has no database, and how to put it right", async ({
  page,
}) => {
  // The server under test has a database, so the health check answers as one without would.
  const answer = { status: "unavailable", database: "not set", build: null };
  await page.route("**/api/health", (route) => route.fulfill({ status: 503, json: answer }));
  for (const path of ["/", "/analysis", "/admin/sign-in"]) {
    await page.goto(path);
    const notice = page.getByTestId("server-notice");
    await expect(notice, path).toContainText("SPOT has no database yet");
    await expect(notice, path).toContainText("MONGODB_URI is not set");
    await expect(
      notice.getByRole("link", { name: "An admin's Settings page says how." }),
    ).toHaveAttribute("href", "/admin/settings");
  }

  // When the database answers again, the notice goes by itself at the next check.
  await page.clock.install();
  await page.goto("/admin/sign-in");
  await expect(page.getByTestId("server-notice")).toBeVisible();
  await page.unroute("**/api/health");
  await page.clock.fastForward(16_000);
  await expect(page.getByTestId("server-notice")).toHaveCount(0);
});
