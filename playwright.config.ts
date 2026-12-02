import { defineConfig, devices } from "@playwright/test";
import { E2E_ADMIN_PASSWORD, E2E_DEMO_PORT, E2E_GUIDE_PORT } from "./tests/e2e/fixtures";

const port = Number(process.env.PORT || 3000);
// Tests that choose the current match drive the one registry every test shares: they run one
// project at a time, after the others, so no other device is handed their robots.
const REGISTRY =
  /(scouter-stream|scouting-client|offline|admin-page|acceptance|event-day)\.spec\.ts/;
// The demo (#374) runs on a server of its own, with SPOT_DEMO=true (tests/e2e/server.ts).
const DEMO = /demo\.spec\.ts/;
// So do the Usage Guide's screenshots (#445), so they show only what their test does.
const GUIDE = /usage-guide\.spec\.ts/;

export { E2E_ADMIN_PASSWORD };

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  // Screenshots (#392, tests/e2e/modules.spec.ts) are compared on Linux only, where CI runs:
  // macOS and Windows draw the same text a little differently. One per project, committed under
  // tests/e2e/__screenshots__; a run writes one that is missing, and CI uploads it (README.md).
  snapshotPathTemplate: "{testDir}/__screenshots__/{testFileName}/{arg}-{projectName}{ext}",
  ignoreSnapshots: process.platform !== "linux",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "on-first-retry",
    // The service worker (#361) is tested on its own (tests/e2e/offline.spec.ts); elsewhere it
    // would keep each test's pages and hide what the server sends.
    serviceWorkers: "block",
  },
  projects: [
    // Scouters primarily use personal phones (docs/spec/02, NF-1); test the mobile viewport first.
    {
      name: "mobile-chromium",
      use: { ...devices["Pixel 7"] },
      testIgnore: [REGISTRY, DEMO, GUIDE],
    },
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: [REGISTRY, DEMO, GUIDE],
    },
    // #445: the Usage Guide's screenshots, on a phone and a desktop, on a server of their own. They
    // are compared as the module screenshots are, and kept beside the guide that shows them. No
    // retry: a second try would start where the first left the server, with a match chosen.
    {
      name: "usage-guide",
      retries: 0,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: `http://localhost:${E2E_GUIDE_PORT}`,
        locale: "en-US",
        timezoneId: "America/Chicago",
      },
      testMatch: GUIDE,
      snapshotPathTemplate: "{testDir}/../../docs/usage-guide/images/{arg}{ext}",
    },
    // DM-MODE-1: a visitor on a phone held sideways, on the demo server, which nothing else uses.
    {
      name: "demo",
      use: { ...devices["Pixel 7 landscape"], baseURL: `http://localhost:${E2E_DEMO_PORT}` },
      testMatch: DEMO,
    },
    {
      name: "scouter-stream",
      use: { ...devices["Desktop Chrome"] },
      testMatch: /scouter-stream\.spec\.ts/,
      dependencies: ["mobile-chromium", "desktop-chromium", "webkit-phone"],
    },
    // The scouting client is used on a phone held sideways (#359).
    {
      name: "scouting-client",
      use: { ...devices["Pixel 7 landscape"] },
      testMatch: /scouting-client\.spec\.ts/,
      dependencies: ["scouter-stream"],
    },
    // Offline (#361, T-8): the service worker keeps the app; signs in to the registry once back.
    {
      name: "offline",
      use: { ...devices["Pixel 7 landscape"], serviceWorkers: "allow" },
      testMatch: /offline\.spec\.ts/,
      dependencies: ["scouting-client"],
    },
    {
      name: "admin-page",
      use: { ...devices["Desktop Chrome"] },
      testMatch: /admin-page\.spec\.ts/,
      dependencies: ["offline"],
    },
    // Phase 2's exit criterion (#363, W-1): phones and an admin, each in a context of its own.
    {
      name: "acceptance",
      use: { ...devices["Desktop Chrome"] },
      testMatch: /acceptance\.spec\.ts/,
      dependencies: ["admin-page"],
    },
    // Phase 4's exit criterion (#417, W-3): an event from start to finish. It makes an event of
    // its own the active one, and makes the shared one active again when done.
    {
      name: "event-day",
      use: { ...devices["Desktop Chrome"] },
      testMatch: /event-day\.spec\.ts/,
      dependencies: ["acceptance"],
    },
    // NF-1, SC-16 (#443): Safari's engine on an iPhone, which many scouters use. Signing in and
    // the waiting page held upright; the scouting journey held sideways, after every other test
    // that chooses the current match. Playwright's WebKit is close to Safari, not Safari, so a
    // match is also scouted on a real iPhone by hand (document 23, NF-1).
    { name: "webkit-phone", use: { ...devices["iPhone 15"] }, testMatch: /\/sign-in\.spec\.ts$/ },
    {
      name: "webkit-scouting",
      use: { ...devices["iPhone 15 landscape"] },
      testMatch: /scouting-client\.spec\.ts/,
      dependencies: ["event-day"],
    },
    // Playwright's WebKit can't load a page from the service worker with no connection, so the
    // offline tests say so there, and are skipped (tests/e2e/offline.spec.ts).
    {
      name: "webkit-offline",
      use: { ...devices["iPhone 15 landscape"], serviceWorkers: "allow" },
      testMatch: /offline\.spec\.ts/,
      dependencies: ["webkit-scouting"],
    },
  ],
  webServer: [
    {
      // Expects `npm run build` to have run (CI does); locally reuses a running server. Starts an
      // in-memory MongoDB seeded with an active event, then `next start` (tests/e2e/server.ts).
      command: "npx tsx tests/e2e/server.ts",
      url: `http://localhost:${port}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000, // the first run downloads mongod
      // A test-only value, not a secret: tests/e2e/admin-sign-in.spec.ts signs in with it.
      env: { SPOT_ADMIN_PASSWORD: process.env.SPOT_ADMIN_PASSWORD ?? E2E_ADMIN_PASSWORD },
    },
    {
      // The Usage Guide's screenshots (#445): the same seed, on a database of its own.
      command: "npx tsx tests/e2e/server.ts",
      url: `http://localhost:${E2E_GUIDE_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        E2E_GUIDE: "1",
        SPOT_ADMIN_PASSWORD: process.env.SPOT_ADMIN_PASSWORD ?? E2E_ADMIN_PASSWORD,
      },
    },
    {
      // The demo (#374): the same build, with SPOT_DEMO=true, on an empty database of its own.
      command: "npx tsx tests/e2e/server.ts",
      url: `http://localhost:${E2E_DEMO_PORT}/api/demo`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        E2E_DEMO: "1",
        SPOT_ADMIN_PASSWORD: process.env.SPOT_ADMIN_PASSWORD ?? E2E_ADMIN_PASSWORD,
      },
    },
  ],
});
