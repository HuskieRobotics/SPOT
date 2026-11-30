import { readFileSync } from "node:fs";
import { devices, expect, test } from "@playwright/test";
import { NOT_FLAGGED } from "../../src/data/types";
import { E2E_ADMIN_PASSWORD, E2E_ROSTER } from "./fixtures";
import {
  accept,
  card,
  expectValid,
  finish,
  phone,
  screen,
  scoutAuto,
  signIn,
  signOut,
  stored,
} from "./scouting";

// Phase 4's exit criterion (docs/spec/17 §3, gate W-3; #417): an event from start to finish, with
// the pieces of Phase 4 together. An admin creates the event from the admin page and runs its
// first match from TBA's recorded schedule (T-9). Three scouters scout it, one with no
// connection. The admin scans that phone's QR code (#411), flags one record and deletes another
// (#410), and the public analysis page shows the event as those changes leave it. MongoDB is read
// to check each step.
//
// Runs last, in its own project (playwright.config.ts): it makes its event the active one, which
// every device signs in to, and makes the shared one active again when it is done.

const [ALEX, JORDAN, ZOE] = E2E_ROSTER.map(([id, name]) => ({ id, name }));
const DESKTOP = devices["Desktop Chrome"];
/** The event the other browser tests use (tests/e2e/server.ts), active again afterwards. */
const SHARED_EVENT = "2026mnwi_e2e";

/** TBA's recorded 2026mnwi Qual 1, as the server reads it. */
const qual1: string[] = (() => {
  const matches = JSON.parse(
    readFileSync("tools/oracle/fixtures/tba/2026mnwi/matches.json", "utf8"),
  ) as { key: string; alliances: Record<"red" | "blue", { team_keys: string[] }> }[];
  const m = matches.find((x) => x.key === "2026mnwi_qm1")!;
  return [...m.alliances.red.team_keys, ...m.alliances.blue.team_keys].map((k) => k.slice(3));
})();

test.afterAll(async ({ request }) => {
  await request.post("/api/admin/session", { data: { password: E2E_ADMIN_PASSWORD } });
  await request.post("/api/admin/settings", { data: { activeEvent: SHARED_EVENT } });
});

test("W-3, T-7, AD-12 to AD-15, AD-19 to AD-21, OF-4: an admin creates an event and runs a match; one phone has no connection and its QR code is scanned; a record is flagged and another deleted; analysis shows what is left", async ({
  browser,
}) => {
  test.setTimeout(120_000);

  // The admin creates the event from the admin page, which makes it active (DV-12a).
  const admin = await (await browser.newContext({ ...DESKTOP })).newPage();
  admin.on("dialog", (d) => void d.accept());
  await admin.goto("/admin");
  await admin.getByLabel("Admin password").fill(E2E_ADMIN_PASSWORD);
  await admin.getByRole("button", { name: "Sign in" }).click();
  await expect(admin.getByRole("heading", { name: "SPOT admin" })).toBeVisible();
  const label = `day${Date.now().toString(36)}`;
  const code = `2026mnwi_${label}`;
  await admin.getByText("New event", { exact: true }).click();
  await admin.getByLabel("TBA event key").fill("2026mnwi");
  await admin.getByLabel("Label", { exact: true }).fill(label);
  await admin.getByRole("button", { name: "Create and make active" }).click();
  await expect(admin.getByText(`Created ${code}; it is the active event.`)).toBeVisible();
  await expect(admin.getByLabel("Active event")).toHaveText(code);
  const joinCode = (await admin.getByLabel("Join code", { exact: true }).textContent())!.trim();
  const { event } = (await (await admin.request.get("/api/admin/settings")).json()) as {
    event: { _id: string; code: string };
  };
  expect(event.code).toBe(code);

  // Three scouters sign in with the new event's join code, and are given robots in Qual 1, which
  // comes from TBA's schedule.
  const phones = {
    alex: await phone(browser),
    jordan: await phone(browser),
    zoe: await phone(browser),
  };
  await signIn(phones.alex.page, ALEX.name, joinCode);
  await signIn(phones.jordan.page, JORDAN.name, joinCode);
  await signIn(phones.zoe.page, ZOE.name, joinCode);
  await admin.getByRole("button", { name: "Choose Qual 1", exact: true }).click();
  await expect(admin.getByLabel("Current match")).toHaveText("Qual 1");
  const teams = {
    alex: await accept(phones.alex.page, "Qual 1"),
    jordan: await accept(phones.jordan.page, "Qual 1"),
    zoe: await accept(phones.zoe.page, "Qual 1"),
  };
  expect(new Set(Object.values(teams)).size).toBe(3);
  expect(qual1).toEqual(expect.arrayContaining(Object.values(teams)));

  // Fewer than six: the admin sends them in (RT-6).
  await admin.getByRole("button", { name: "Start match" }).click();
  for (const p of Object.values(phones))
    await expect(p.page.getByTestId("scouting-info")).toContainText("Qual 1 | Team");

  // Zoe's phone has no connection for the whole match (OF-1). After 45 s with no heartbeat the
  // phone knows, and so does the admin (OF-7, RT-25).
  const zoe = phones.zoe.page;
  await phones.zoe.context.setOffline(true);
  await zoe.clock.fastForward("00:50");
  await expect(zoe.getByTestId("connection")).toHaveText("Disconnected");
  await expect(card(admin, ZOE.name)).toContainText("○ Disconnected");

  // Alex and Jordan scout and send; Zoe scouts an A-Stop in auto, which the Stats count.
  await scoutAuto(phones.alex.page);
  await scoutAuto(phones.jordan.page);
  const s = screen(zoe);
  await s.button("preloadFuel").click();
  await s.clock.click();
  await s.button("aStop").click();
  await expect(s.readout).toContainText("aStop");
  for (const p of [phones.alex.page, phones.jordan.page]) {
    await finish(p);
    await expect(p.getByRole("status")).toHaveText("Match sent.");
  }

  // Zoe's record can't be sent, so the phone shows its QR code (SC-41).
  await finish(zoe);
  const sheet = zoe.getByRole("dialog", { name: "Match QR code" });
  const qr = sheet.getByTestId("match-qr");
  await expect(qr.locator("svg")).toBeVisible();
  const picture = await qr.screenshot();
  await sheet.getByRole("button", { name: "Tap to dismiss" }).click();
  await expect(zoe.getByTestId("not-sent")).toHaveText("1 not sent");

  // AD-19, AD-20: the admin scans a picture of that phone's code, sees what it holds, and sends it.
  // It is scanned as the page opens, before the page has its events: such a code is read once
  // they arrive (#417; it was dropped).
  const scanner = await admin.context().newPage();
  await scanner.goto("/admin/scanner");
  await expect(scanner.getByRole("heading", { name: "QR scanner" })).toBeVisible();
  await scanner.getByLabel("Scan a photo").setInputFiles({
    name: "zoe.png",
    mimeType: "image/png",
    buffer: picture,
  });
  const scanned = scanner.getByRole("region", { name: "Scanned record" });
  await expect(scanned).toContainText(`Qual 1, team ${teams.zoe}`);
  await expect(scanned).toContainText(code);
  await scanned.getByRole("button", { name: "Send" }).click();
  await expect(scanner.getByRole("status").last()).toHaveText(`Sent Qual 1, team ${teams.zoe}.`);

  // OF-2, AD-21: when Zoe's phone is back, it sends the record itself; the server already has it
  // from the scan, so it is not stored twice, and the phone has nothing left to send.
  await phones.zoe.context.setOffline(false);
  await expect(zoe.getByTestId("connection")).toHaveText("Connected");
  await expect(zoe.getByTestId("not-sent")).toHaveCount(0);

  // MongoDB: one valid record per robot. Zoe's came from the scan, so it names no scouter (DM-16).
  const records = await stored(event._id, "qual", 1);
  expectValid(records);
  const byTeam = (team: string) => records.filter((r) => r.team === team);
  expect(byTeam(teams.alex)).toMatchObject([{ scouterId: ALEX.id, source: "app" }]);
  expect(byTeam(teams.jordan)).toMatchObject([{ scouterId: JORDAN.id, source: "app" }]);
  expect(byTeam(teams.zoe)).toMatchObject([{ scouterId: null, source: "qr" }]);
  expect(byTeam(teams.zoe)[0].actions.map((a) => a.id)).toEqual(["preloadFuel", "aStop"]);
  for (const r of records)
    expect(r).toMatchObject({ coverage: "full", superseded: false, flag: NOT_FLAGGED });

  // AD-10 to AD-15: on the edit page, the admin flags Alex's record and deletes Jordan's.
  const edit = await admin.context().newPage();
  edit.on("dialog", (d) => void d.accept());
  await edit.goto("/admin/edit");
  await edit.getByLabel("Event", { exact: true }).selectOption(code);
  await expect(edit.getByTestId("record-count")).toHaveText(`3 records at ${code}, newest first.`);
  const row = (team: string) =>
    edit.getByRole("list", { name: "Records" }).getByRole("listitem", {
      name: `Qual 1, team ${team}`,
    });
  const status = edit.getByRole("status");
  await row(teams.alex).getByRole("button", { name: "Flag", exact: true }).click();
  await row(teams.alex)
    .getByLabel(/Why it needs review/)
    .fill("Watched the wrong robot in auto");
  await row(teams.alex).getByRole("button", { name: "Flag for review" }).click();
  await expect(status).toHaveText(`Flagged Qual 1, team ${teams.alex}.`);
  await row(teams.jordan).getByRole("button", { name: "Delete" }).click();
  await expect(status).toHaveText(`Deleted Qual 1, team ${teams.jordan}.`);
  await expect(edit.getByTestId("record-count")).toHaveText(`2 records at ${code}, newest first.`);

  const after = await stored(event._id, "qual", 1);
  expect(after.map((r) => r.team).sort()).toEqual([teams.alex, teams.zoe].sort());
  expect(after.find((r) => r.team === teams.alex)!.flag).toMatchObject({
    flagged: true,
    source: "human",
    reason: "Watched the wrong robot in auto",
  });

  // AN-1, AN-14, AN-18a: the public analysis page, with no admin session, shows the two records
  // left: Alex's flagged, Zoe's scanned one with its A-Stop. Jordan's robot is gone.
  const analysis = await (await browser.newContext({ ...DESKTOP })).newPage();
  await analysis.goto(`/analysis?event=${code}`);
  await expect(analysis.getByRole("heading", { name: code })).toBeVisible();
  await expect(analysis.getByTestId("event-summary")).toHaveText("2 scouting records, 2 teams.");
  const list = analysis.getByRole("list", { name: "Teams" });
  await expect(list.getByRole("button")).toHaveCount(2);
  const teamButton = (team: string) =>
    list.getByRole("button", { name: new RegExp(`^${team}\\b`) });
  await expect(teamButton(teams.jordan)).toHaveCount(0);

  await teamButton(teams.alex).click();
  await expect(
    analysis.getByRole("heading", { name: new RegExp(`^Team ${teams.alex}\\b`) }),
  ).toBeVisible();
  await expect(analysis.getByTestId("team-notes")).toHaveText(
    "1 match scouted · 1 flagged for review",
  );

  await teamButton(teams.zoe).click();
  await expect(
    analysis.getByRole("heading", { name: new RegExp(`^Team ${teams.zoe}\\b`) }),
  ).toBeVisible();
  await expect(analysis.getByTestId("team-notes")).toHaveText("1 match scouted");
  await expect(
    analysis.getByRole("region", { name: "Team Stats" }).locator('[data-stat="A-Stop Count"]'),
  ).toContainText("1.00");

  // SEC-8: no scouter's name on a public page.
  for (const { name } of [ALEX, JORDAN, ZOE])
    await expect(analysis.locator("body")).not.toContainText(name);

  for (const p of Object.values(phones)) {
    await signOut(p.page);
    await p.context.close();
  }
  await analysis.context().close();
  await admin.context().close();
});
