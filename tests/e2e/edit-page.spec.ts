import { expect, test, type Page } from "@playwright/test";
import { MongoClient } from "mongodb";
import { JOIN_CODE_HEADER } from "../../src/auth/join-code";
import { updateSchedule } from "../../src/db/schedules";
import { scouterCollection } from "../../src/db/scouters";
import { E2E_ADMIN_PASSWORD, E2E_MONGO_URI, E2E_ROSTER } from "./fixtures";

// #410, T-7 (the edit journey), AD-10 to AD-15, AN-18a, RT-35: an admin finds a record, flags it
// and sees the flag in analysis, makes an older record the one that counts, and deletes one. The
// test makes an event of its own, so no other test reads what it changes.

const [ALEX_ID, ALEX] = E2E_ROSTER[0];

interface Made {
  _id: string;
  code: string;
  joinCode: string;
}

let nonces = 0;
const record = (team: string, submittedAt: number, actions: string[]) => ({
  level: "qual",
  matchNumber: 1,
  team,
  scouterId: ALEX_ID,
  nonce: `ed${Date.now().toString(36).slice(-6)}${String(++nonces).padStart(4, "0")}`,
  submittedAt,
  clientVersion: "6.0.0",
  coverage: "full",
  actions: actions.map((id, i) => ({
    id,
    ts: 150_000 - i * 1_000,
    phase: "auto",
    segment: null,
    segmentKind: null,
    segmentIndex: null,
  })),
});

async function send(page: Page, event: Made, records: ReturnType<typeof record>[]) {
  const response = await page.request.post("/api/scouter/performances", {
    headers: { [JOIN_CODE_HEADER]: event.joinCode },
    data: { eventId: event._id, records },
  });
  expect(response.status()).toBe(200);
}

test("#410 T-7, AD-10 to AD-15, RT-35: an admin flags, promotes and deletes records", async ({
  page,
}) => {
  await page.goto("/admin/edit");
  await page.getByLabel("Admin password").fill(E2E_ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Edit data" })).toBeVisible();

  // An event of this test's own, with a robot scouted twice (a re-scout) and one other robot.
  const label = `edit${test.info().project.name.replace(/\W/g, "")}${Date.now().toString(36)}`;
  const created = await page.request.post("/api/admin/events", {
    data: { tbaKey: "2026mnwi", label },
  });
  expect(created.status()).toBe(201);
  const event = (await created.json()) as Made;
  await send(page, event, [
    record("3061", 1_000, ["startGame", "score", "score"]),
    record("3061", 2_000, ["startGame", "score"]),
    record("254", 1_500, ["startGame"]),
  ]);

  // AD-10, AD-11: choose the event; the records come newest first, and filter by team.
  await page.reload(); // the page lists the events it found when it opened
  await page.getByLabel("Event", { exact: true }).selectOption(event.code);
  const count = page.getByTestId("record-count");
  await expect(count).toHaveText(`3 records at ${event.code}, newest first.`);
  await page.getByLabel("Team", { exact: true }).fill("frc3061");
  await expect(count).toHaveText(`2 of 3 records at ${event.code}.`);
  const rows = page.getByRole("list", { name: "Records" }).getByRole("listitem", {
    name: "Qual 1, team 3061",
  });
  await expect(rows).toHaveCount(2);
  const [rescout, first] = [rows.nth(0), rows.nth(1)];
  await expect(rescout).toContainText(ALEX);
  await expect(first).toContainText("Replaced by another record");

  // AD-13: a record's actions, in order and counted.
  await first.getByText("3 actions").click();
  await expect(first.getByRole("list", { name: "Count of each action" })).toContainText("score: 2");

  // AD-13a, AD-14, AN-18a: flag the record that counts; the team's page says so.
  await rescout.getByRole("button", { name: "Flag", exact: true }).click();
  await rescout.getByLabel(/Why it needs review/).fill("Two robots look swapped");
  await rescout.getByRole("button", { name: "Flag for review" }).click();
  const status = page.getByRole("status");
  await expect(status).toHaveText("Flagged Qual 1, team 3061.");
  await expect(rescout).toContainText("Flagged by an admin: Two robots look swapped");

  const analysis = await page.context().newPage();
  await analysis.goto(`/analysis?event=${event.code}&team=3061`);
  await expect(analysis.getByText(/1 flagged for review/)).toBeVisible();

  // RT-35: make the first record the one analysis uses; the re-scout is replaced.
  await first.getByRole("button", { name: "Use this record" }).click();
  await expect(status).toHaveText("Analysis now uses Qual 1, team 3061.");
  await expect(rows.nth(0)).toContainText("Replaced by another record");
  await expect(rows.nth(1)).not.toContainText("Replaced by another record");
  await analysis.reload();
  await expect(analysis.getByRole("heading", { name: /^Team 3061/ })).toBeVisible();
  await expect(analysis.getByText(/flagged for review/)).toHaveCount(0);

  // AD-15: delete the record analysis uses, after confirming; the re-scout counts again.
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain(`Qual 1, team 3061, scouted by ${ALEX}`);
    void dialog.accept();
  });
  await rows.nth(1).getByRole("button", { name: "Delete" }).click();
  await expect(status).toHaveText("Deleted Qual 1, team 3061.");
  await expect(count).toHaveText(`1 of 2 records at ${event.code}.`);
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).not.toContainText("Replaced by another record");
  await analysis.reload();
  await expect(analysis.getByText(/1 flagged for review/)).toBeVisible();

  // Clearing the flag.
  await rows.nth(0).getByRole("button", { name: "Clear flag" }).click();
  await expect(status).toHaveText("Cleared the flag on Qual 1, team 3061.");
  await expect(rows.nth(0)).not.toContainText("Flagged");
  await analysis.close();
});

test("#414 T-7, AD-16, SEC-6a, DV-21: an admin finds a robot nobody scouted, moves a record to it, and merges two scouters", async ({
  page,
}) => {
  await page.goto("/admin/edit");
  await page.getByLabel("Admin password").fill(E2E_ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Edit data" })).toBeVisible();

  // An event of this test's own, with a typed schedule, and a scouter added twice. Both scouter
  // records are rebuilt-from-v5 ones, which no sign-in list shows, so no other test sees them.
  const suffix = `${test.info().project.name.replace(/\W/g, "")}${Date.now().toString(36)}`;
  const created = await page.request.post("/api/admin/events", {
    data: { tbaKey: "2026mnwi", label: `fix${suffix}` },
  });
  expect(created.status()).toBe(201);
  const event = (await created.json()) as Made;
  const [kept, twice] = [`CaseyMorgan${suffix}`, `CaseyMorgn${suffix}`];
  const client = await MongoClient.connect(E2E_MONGO_URI);
  try {
    const db = client.db();
    await updateSchedule(db, event._id, {
      manual: [
        {
          level: "qual",
          number: 1,
          key: "manual_q1",
          red: ["3061", "254", "1678"],
          blue: ["111", "118", "2338"],
        },
      ],
    });
    await scouterCollection(db).insertMany([
      {
        _id: kept,
        tenantId: "default",
        displayName: "Casey Morgan",
        aliases: [],
        legacy: true,
        createdAt: 1,
      },
      {
        _id: twice,
        tenantId: "default",
        displayName: "Casey Morgn",
        aliases: [],
        legacy: true,
        createdAt: 1,
      },
    ]);
  } finally {
    await client.close();
  }
  // Casey watched 254 but the record says 3061, which Alex scouted too.
  await send(page, event, [
    record("3061", 1_000, ["startGame", "score"]),
    { ...record("3061", 2_000, ["startGame"]), scouterId: twice },
  ]);
  await page.reload();
  await page.getByLabel("Event", { exact: true }).selectOption(event.code);
  await expect(page.getByTestId("record-count")).toHaveText(
    `2 records at ${event.code}, newest first.`,
  );

  // AD-16: every other robot in the match is listed as not scouted.
  const missed = page.getByRole("list", { name: "Robots not scouted" }).getByRole("listitem");
  await expect(missed).toHaveCount(5);
  await expect(missed.filter({ hasText: "Qual 1 · 254" })).toHaveCount(1);

  // #414, DV-21: move Casey's record to 254; it says what it was scouted as, and 254 is scouted.
  const caseys = page
    .getByRole("list", { name: "Records" })
    .getByRole("listitem")
    .filter({ hasText: "Casey Morgn" });
  await caseys.getByRole("button", { name: "Correct match or team" }).click();
  await caseys.getByLabel("Team").selectOption("254");
  await caseys.getByRole("button", { name: "Move record" }).click();
  await expect(page.getByRole("status")).toHaveText("Moved Qual 1, team 3061 to Qual 1, team 254.");
  const moved = page.getByRole("listitem", { name: "Qual 1, team 254" });
  await expect(moved).toContainText("Corrected by an admin: scouted as Qual 1, team 3061");
  await expect(missed).toHaveCount(4);
  await expect(missed.filter({ hasText: "Qual 1 · 254" })).toHaveCount(0);

  // SEC-6a: merge the second Casey into the first; the record keeps its ID and shows the name.
  const merge = page.getByRole("region", { name: "Merge scouters" });
  await merge.getByLabel("Keep").selectOption(kept);
  await merge.getByLabel("Merge into it").selectOption(twice);
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain(`Records scouted as ${twice} will show Casey Morgan`);
    void dialog.accept();
  });
  await merge.getByRole("button", { name: "Merge" }).click();
  await expect(merge.getByTestId("merge-message")).toHaveText(
    `Merged Casey Morgn (${twice}) · from v5 into Casey Morgan.`,
  );
  await expect(moved).toContainText("Casey Morgan");
  await expect(merge.getByLabel("Merge into it").locator(`option[value="${twice}"]`)).toHaveCount(
    0,
  );
});
