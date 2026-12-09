# 21 — Data model v2 and the v5 → v6 migration

Phase 0 step 5 of document 17. Document 03 describes what v5 stores and carries the DM-\*
requirements; this document describes what v6 stores, why it differs, and how existing data
gets there. The JSON Schemas are the source of truth:

| File                                                 | Document             | Collection              | Types                  |
| ---------------------------------------------------- | -------------------- | ----------------------- | ---------------------- |
| `src/data/schema/team-match-performance.schema.json` | one robot, one match | `teamMatchPerformances` | `TeamMatchPerformance` |
| `src/data/schema/event.schema.json`                  | an event             | `events`                | `SpotEvent`            |
| `src/data/schema/scouter.schema.json`                | a person who scouts  | `scouters`              | `Scouter`              |
| `src/data/schema/settings.schema.json`               | a tenant's settings  | `settings`              | `Settings`             |
| `src/data/schema/schedule.schema.json`               | an event's schedule  | `schedules`             | `Schedule`             |
| `src/data/schema/scouter-session.schema.json`        | a registry entry     | `scouterSessions`       | `ScouterSession`       |
| `src/data/schema/assignment.schema.json`             | a robot's holders    | `assignments`           | `Assignment`           |

Types are in `src/data/types.ts`, validation in `src/data/validate.ts`, placement logic in
`src/data/phase.ts`, and the migration in `src/migrate/v5-to-v6.ts` with the CLI
`npm run migrate`. The Ajv plumbing is shared with the configuration schemas (`src/lib`).

## 1. What changed from v5, and why

| Id    | Change                                                                                                                                                                                                                                                                                                                                                                                                                  | Source                  |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| DV-1  | **An action carries where it happened**: `phase`, `segment`, `segmentKind`, `segmentIndex` beside `id`. `id` is the button id with no period prefix. Analysis filters on `phase` instead of matching a dozen composite spellings; the v5 composite id stays derivable. `segmentIndex` is always the field clock's slot of a repeating segment (decided 2026-11-20, #326); v5 numbered a kind's shifts per kind instead. | doc 20 §2.1             |
| DV-2  | **No per-action `_id`.** v5 stored a full ObjectId on every action, which is thousands of unused ids per event.                                                                                                                                                                                                                                                                                                         | BL-31                   |
| DV-3  | **`team` is a string team key**, always: `"3061"`, or `"2338B"` for a second robot at an off-season event. Replaces `robotNumber`. v5 mixed strings from TBA with numbers from the FIRST API, compared with `==`, and could not store a B robot at all.                                                                                                                                                                 | DM-1a, D-7, BL-308      |
| DV-4  | **`scouterId` is a student ID** and points at a `scouters` record, or is `null`. v5 concatenated a typed first and last name into the field.                                                                                                                                                                                                                                                                            | SEC-6                   |
| DV-5  | **`source` replaces the `"qrcode"` sentinel.** A scanned record is `source: "qr"` with no scouter, rather than a fake scouter named `qrcode`.                                                                                                                                                                                                                                                                           | DM-2                    |
| DV-6  | **Flag metadata**: `flag { flagged, reason, source, at }` rather than a bare boolean, because a rule can now flag a record and a person needs to know which rule and why.                                                                                                                                                                                                                                               | BL-208, RT-36           |
| DV-7  | **Hook fields exist from the start**: `notes`, `tags`, `coverage`, `superseded`.                                                                                                                                                                                                                                                                                                                                        | BL-35, BL-193, RT-34/35 |
| DV-8  | **`tenantId` on every document**, single-valued in v6. Reserving it now avoids migrating live scouting data when a hosted instance arrives.                                                                                                                                                                                                                                                                             | DM-7f, BL-197           |
| DV-9  | **Events carry `tbaKey` and `label` split out**, plus the write-gating `joinCode`.                                                                                                                                                                                                                                                                                                                                      | DM-6, SEC-2/3           |
| DV-10 | **Missing means `null`**, everywhere.                                                                                                                                                                                                                                                                                                                                                                                   | DM-1b, D-7a             |
| DV-11 | **Renames for plain meaning**: `timestamp` → `submittedAt`, `eventNumber` → `eventId`, `robotNumber` → `team` (DV-3), `matchId` → `matchKey`, `matchId_rand` → `nonce`, `actionQueue` → `actions`.                                                                                                                                                                                                                      | —                       |
| DV-12 | **`EVENT_NUMBER` becomes `activeEventId`.** It was never a number, and which kind of identifier it holds is not the reader's problem. The admin UI selects an event by its `code`, which is what a person recognizes.                                                                                                                                                                                                   | CF-4, DM-7              |

Added in Phase 2 (#351), for what the server must keep across a restart:

| Id    | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Source                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| DV-13 | **A settings document per tenant**, `_id` the tenant id: `activeEventId` (DV-12a), the start rules (`quorum`, default 6, and `startOnFirstScouter`, default off) and the field orientation (`fieldFlipped`). Read per request through a 2 s cache, so a change needs no restart; a tenant without one gets the defaults. Secrets are never stored here.                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ADR 0003, RT-12a, A-19 |
| DV-14 | **A schedule document per event**, `_id` the event id: the last schedule read from TBA, the manual schedule, and the current match (a level and number). A slot not typed yet is `null`, and a typed row can be `locked` (AD-25a). For each level, the typed matches are used when there are any (AD-8a).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | D-4, AD-8, RT-16       |
| DV-15 | **The scouter registry is saved** (decided 2026-11-24). Memory stays the only thing assignment reads; each change is written to `scouterSessions` in the background, in order per entry, retried until it succeeds, so a slow or unreachable database never delays a scouter. The server reads the entries once at startup. Connection state is not stored, so after a restart every scouter is disconnected, keeps their robot (RT-25) and returns when their device reconnects, the same path as a dropped connection. One entry per person per event, `<event id>:<student id>`; an event's entries are removed when the active event changes. An entry also keeps whether its scouter accepted the assignment and was sent into the match, and when they signed in, which orders assignment (#353). | RT-24 to RT-35         |
| DV-16 | **Who held each robot in each match**, saved the same way (#353): one document per event, match and robot (`<event id>:<match>:<team>`), listing its holders in order, each with when they started and stopped, why they stopped (`released`, `unassigned`, or null for whoever finished), and whether they got it after someone had started scouting the match. When a record arrives, this answers RT-35 (who held the robot at the end), RT-34 (did they join late) and RT-36 (was it a replacement); `holderAtEnd` and `wasReplacement` in `src/sessions/registry.ts`.                                                                                                                                                                                                                              | RT-31 to RT-36         |
| DV-17 | **A match is a level and a number** (decided 2026-11-24): `level` is `qual` or `playoff`, and `matchNumber` counts within it, as the field does (Qual 1 to N, Playoff 1 to 16; document 06 RT-22a). Performances, schedule matches, registry entries (`matchLevel`) and assignment histories all carry it, and the current match is `{ level, number }`. Analysis orders qualifications before playoffs, counts Qual 5 and Playoff 5 as two matches, and joins TBA's results to qualifications only. Migrated 2025 and 2026 data is all `qual`: neither event scouted playoffs. The QR code carries it too (#358).                                                                                                                                                                                      | RT-22a, DM-11          |
| DV-18 | **A v6 record's `matchKey` and `nonce`** (#358): the device makes the nonce when the scouter finishes a match, 12 lowercase base-36 characters (`newNonce`, about 62 random bits), and the key is `q12-3061-<nonce>` (`p` for a playoff; `performanceKey`). The key names no scouter, so the copy scanned from a QR code and the copy synced later have the same key and nonce, and the second is a duplicate. Migrated records keep v5's `matchId` and `matchId_rand`.                                                                                                                                                                                                                                                                                                                                 | DV-11, DM-16           |

Added in Phase 3 (#382), for the analysis dashboard:

| Id    | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Requires                     |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| DV-19 | **What TBA last said about each event**, one document per event (`tbaData`, `_id` the event id): its matches, keeping only what enrichment reads (level, number, alliances' team keys, score breakdown), its component OPRs, and its teams with TBA's nicknames, with when TBA was read. Read again when more than five minutes old; when TBA can't be read, the last copy serves, so the dashboard works the same without TBA, with fewer values. v5 kept one copy in memory for whichever event was asked last (F-6). | AN-6, AN-9, AN-12, NF-6, F-6 |

Added in Phase 4 (#410, #414), for the edit page:

| Id    | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Requires             |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| DV-20 | **A deleted record is kept apart** (decided 2026-11-27): an admin's delete (AD-15) moves the record, whole, to `deletedPerformances`, with `deletedAt`. Nothing that reads performances has to leave deleted ones out, and the record's nonce still answers a copy sent again (from a phone's unsent list, or a QR code scanned later) as a duplicate, which a delete for good could not. Its schema is the performance's plus `deletedAt`, built from it so the two cannot drift. Restoring one is not built. | AD-15, DV-18         |
| DV-21 | **A corrected record says what it was** (decided 2026-11-29, #414): an admin who moves a record to another match or team keeps, in `correctedFrom`, the level, match number and team it arrived with and when it was last corrected. Absent on a record never corrected, and removed when it is moved back. `matchKey` keeps what the device sent. Scouters merged by an admin (SEC-6a) keep the merged IDs in `aliases`, indexed.                                                                             | AD-16, SEC-6a, DV-18 |

Deliberate redundancy: the placement could be recomputed from `ts` and the season's
configuration, but the configuration is edited between seasons and sometimes within one, so
storing it keeps the data self-describing. `matchKey` is kept verbatim from v5 for the same
reason: it is the historical de-duplication key and embeds the original scouter spelling that
QR twin detection relies on.

## 2. Placing an action (`src/data/phase.ts`)

The match clock counts **down**. A phase begins when the time remaining reaches its `startMs`,
so the active phase is the most recent one to have begun, which is the smallest `startMs` that
is still `>=` the time remaining. Segments work the same way inside their phase, and a
repeating segment's index is `floor((segment.startMs − remaining) / intervalMs) + 1`, capped at
`repeat.count`. Before the first phase begins there is no phase, which is how a pre-match
action such as a preload is represented.

Two routes reach the same answer, and the migration uses both:

- `splitActionId(config, id)` reads the period out of a v5 composite id, longest prefix first
  so `teleopTransition` is never read as `teleop` followed by a button called
  `TransitionStoring`.
- `placeAt(config, ts)` reads it off the clock. This is the only route for seasons before 2026,
  whose ids carry no prefix.

The id gives the phase, the segment and the kind; a repeating segment's index always comes from
the clock (decided 2026-11-20, #326). v5's `activeShift2` meant the second _active_ shift,
counted from the scouter's toggle press, so it was slot 3 in one match and slot 4 in another, and
a late press made every later shift late. v6 records the slot, so `active3` means "active, in the
third 25 s slot" in migrated and new data alike.

`compositeActionId` is the inverse, so the v5 id can be reconstructed for the behavioral oracle
and for `countActions` compatibility.

## 3. The migration

Scope is the **2025 and 2026 seasons only** (DM-7g). The transforms are pure functions over
documents (`src/migrate/v5-to-v6.ts`), so a migration can be produced and inspected before
anything is written. Run it once per season, with that season's configuration (v5 kept a database
per season):

```sh
npm run migrate -- --config config/match-scouting.json --from-database          # a dry run
npm run migrate -- --config config/match-scouting.json --from-database --write  # writes
```

It reads v5's database at `V5_MONGODB_URI`, or a `mongoexport` of it (`--performances <file>
--events <file>`), validates every document, and prints the report. `--out <dir>` also writes
the documents and `report.json` as files. With `MONGODB_URI` set it compares with v6's database
and says what it would write; only `--write` writes (#416, `src/migrate/write.ts`). The addresses
come from the environment, never the command line. A document that fails validation stops it
before anything is written. Both databases must answer before it reads anything; if one doesn't,
it says what to fix, as the settings page does (ST-8).

**Writing is insert only, so it can run again** (#416), to finish after a failure, to check it,
or to bring over records scouted in v5 since:

- a document already there, by `_id`, is left as it is, so nothing is doubled, and a record an
  admin corrected or flagged since keeps its changes;
- a record an admin deleted (DV-20) is not brought back, and a v5 scouter merged into a student
  ID (SEC-6a) is not made again;
- an event v6 already has under the same code but another id is left out, with its records, and
  the report names it;
- it refuses when `V5_MONGODB_URI` and `MONGODB_URI` name the same database: v5's collections
  `events` and `teamMatchPerformances` have v6's names;
- the report counts each v5 record as written, already there, deleted, or left out with its
  event, and says whether every one is accounted for (exit 1 if not).

**Left out, and listed (decided 2026-11-29, from the real 2026 and 2025 databases).** All of it
stays in v5's database. v5 kept a database per season, but each gathered more: training on older
games, tests of the next season's configuration under an old event, and records with no event.

- **a record with no match or no team**, which v5 stored as 0 when a phone submitted before
  either was chosen. No analysis could use it. The real 2026 database had two, at
  `2026joh_official`; 2025's had one. Any other invalid value still stops the migration before
  anything is written;
- **a record whose event v5's `events` don't have** (ST-10): no `eventNumber`, a v4 integer
  that v5's conversion missed, or a deleted event's id. v6 keeps every record under its event.
  The report groups them by what `eventNumber` holds, with their matches and dates. The real 2025
  database had 45 with none, submitted from November 2025 to February 2026 while the 2026
  configuration was tested; the oracle's copy of it has none;
- **with `--season <year>`, another year's events, and records submitted in another year**
  (UTC): the report groups the records by event. The real 2025 database had nine 2023 and 2024
  events, whose records used those games' action ids and had no nonce, three records from March
  2023 under `2025cur_official`, and 2026 tests: the 15 records of `2025cur_26testData` and one
  under `2025cur_official`;
- **an event named by `--skip-event <code>`**, or every event but those named by
  `--event <code>`, with its records: a test event, or a misspelled one. The real 2026 database had
  both: `2025ilch_SPOT_TestData`, 15 records scouted in February with a configuration still being
  written (every action id the configuration cannot explain was in it), and `2026joh_offical`,
  with none. From 2025's, the official events and the week 0 practice came over; its testing
  events and those with no records did not. A code v5 does not have stops the migration, so a
  typo cannot migrate the event meant to be skipped.

None of it makes scouter records or counts toward the report's unknown ids, and the report counts
it toward every v5 record.

**Run on v5's real databases (2026-11-29, #416).** Both seasons were migrated from v5's 2025 and
2026 databases into the staging server's database: a dry run, then `--write`. Both reports
account for every v5 record. They are on #416, with students' names replaced by a count.

The cutover steps are in `deploy/README.md`. Tests: `tests/unit/migrate-db.test.ts`.

What it does beyond renaming fields:

- splits each composite id into a button id and a placement, falling back to the clock;
- normalizes team and match numbers, and MongoDB extended JSON (`$oid`, `$numberLong`);
- builds `scouters` records, merging spelling variants of one name by trimming, removing
  spaces and lowercasing, keeping the most common spelling as the display name and reporting
  every merge for an admin to check;
- marks historic duplicates `superseded`, keeping the latest submission, which is what the v5
  pipeline's `removeDuplicates` did (on a tie, the first in export order, as v5 kept it: 2026 has
  one record synced twice with identical content). Who "finished the match" (RT-35) is not knowable from old
  data, so the migration reproduces the old outcome rather than inventing one.

### Results on the real exports

Both seasons migrate with **no invalid documents**.

| Metric                               | 2025 event | 2026 event |
| ------------------------------------ | ---------- | ---------- |
| Performances                         | 407        | 435        |
| Actions                              | 9275       | 10437      |
| Scouters                             | 32         | 31         |
| Superseded duplicates                | 3          | 22         |
| Action ids the config cannot explain | 0          | 0          |

Three things worth knowing about that table:

- **Zero unexplained ids in 2026** is the proof that deriving known ids from phases and buttons
  replaces the hidden catalog layer (F-4, CS-5). Nothing in real data needed the catalog.
- **The 22 superseded records reconcile with the oracle**: its golden report has 435 raw and 413
  after `removeDuplicates`, and 435 − 22 = 413. The migration and the legacy pipeline agree
  about which records are duplicates.
- **2025 gains phases it never had.** Its ids carry no prefix, so the clock supplies auto and
  teleop, and 2025 data becomes filterable by period for the first time.

Three findings the report surfaces rather than silently fixing:

- **One action out of 10,437 disagrees with itself**: `autoRatingShooting4` was recorded with
  the auto prefix at a timestamp that is already in teleop. The recorded id wins, because that
  is what the scouter's client wrote.
- **333 of 6,479 shift actions carry a v5 number that does not fit their clock slot**
  (`shiftNumbering` in the report, in 175 of 435 performances). Under strict alternation shift
  n of a kind falls in slots 2n−1 to 2n; these were recorded after a late or repeated toggle
  press, or in a slot whose label did not flip. The kind is kept as the scouter selected it, and
  the slot is the clock's. The 2026 oracle comparison checks that its per-shift differences come
  only from these performances (#326).
- **Two scouters had more than one spelling**, `FatemaMerchant` with `fatemamerchant` and
  `ishna pilgulwar` with `ishnapilgulwar`. This is exactly the problem student IDs solve going
  forward, and the migration reports each merge so an admin can confirm it.

## 4. Tests

| Test file                        | Guarantees                                                                                                                                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/unit/phase.test.ts`       | Countdown direction at every boundary, shift indexing and its cap, longest-prefix id splitting, and a round trip from every derived prefix back to the recorded id.                      |
| `tests/unit/data-schema.test.ts` | Documents validate; a team key sent as a number, a per-action `_id`, a missing placement field, a missing tenant and an unknown source are all refused with a path and a message.        |
| `tests/unit/migrate.test.ts`     | Both real exports migrate to valid documents; 2026 has no unexplained ids; superseded records reconcile with the oracle golden report; QR records, v5 flags and underscored event codes. |

## 5. Naming the active event

v5 stored the active event in `config.json` as `EVENT_NUMBER`, an ObjectId hex string. The name
says "number", the value is not a number, and the fact that it is an ObjectId is an
implementation detail the reader should never have to know. v5 already hid this in the setup
UI, which presents the event **code** and converts (CF-4).

v6 has no `config.json` (ADR 0003), so the active event is a field in the settings document:

```jsonc
{ "activeEventId": "69a5ac455b39b683634e795e" }
```

- **DV-12a** The settings field is `activeEventId` and holds the event's `_id`. Documents
  reference `eventId` (DV-11), so there is exactly one notion of event identity in the data.
- **DV-12b** Every user-facing surface selects and displays an event by its `code`
  (`2026mnwi_official`), never by its id. Nothing in the UI shows an ObjectId.

Considered and rejected: making `code` the primary key of events and dropping ObjectIds there
entirely, so a performance would read `eventId: "2026mnwi_official"`. It reads better, and the
migration could rewrite the references since it already rewrites every document. It was
rejected because an event code is editable by an admin, so a typo correction would orphan every
performance that referenced it. Identity that a person can retype is identity that can break.

## 6. The database layer (`src/db/`, #351)

Phase 2 is the first phase that stores data (gate W-1). Phase 1 needed no database: the engine
runs on documents it is given.

- **One connection per process** (`client.ts`), from `MONGODB_URI` only, kept on `globalThis`
  so `next dev` reuses it. Code that reads or writes takes a `Db`, so tests pass the in-memory
  MongoDB and only route handlers call `getDb()`.
- **Validators.** Every collection has the schema above as a MongoDB `$jsonSchema` validator,
  strict, so the database refuses a malformed document even if something writes around the
  application (`collections.ts`). MongoDB lacks `$ref` and the `integer` type, so references are
  inlined and `integer` becomes `number`: the driver stores epoch milliseconds as doubles, so only
  the application's validator, which every write passes first, tells an integer from a fraction.
  A keyword MongoDB lacks is an error at startup, so a schema edit cannot weaken the database's
  check unnoticed (`mongo-schema.ts`). Updating a validator needs the database user's `dbAdmin`
  role; without it the server warns and keeps the old validator, and the settings page says so
  (#414).
- **Changing the data model (decided 2026-11-29, #416).** One database keeps every season (NF-11),
  so a stored document may be years old. The data model therefore changes only by adding: a new
  optional field (`correctedFrom`, DV-21) or a new collection (`deletedPerformances`, DV-20), never
  a renamed or removed field, a new required one, or a narrower type. Every document already
  stored stays valid under the new validator, so nothing has to be migrated. A change that cannot
  be made by adding ships, in the same pull request, with a migration over every document it
  touches, run as the server starts or as a script, and tested on the oracle's 2025 and 2026 data
  migrated into one database (`tests/e2e/server.ts` holds both). A new game is not such a change:
  it changes the configuration, and each event is read with its own year's (CS-17).
- **Indexes** lead with `tenantId` (DV-8). A performance's `nonce` is unique among the current
  (not superseded) records of an event, because the migration keeps v5's duplicates as
  superseded copies (§3); code that de-duplicates looks a nonce up across all records.
- **A document written whole, or inserted the first time** (a schedule, a TBA copy, a scouter, a
  deleted record) goes through `replaceOrInsert` (`src/db/upsert.ts`). Its filter names
  `tenantId` beside `_id`, so MongoDB does not retry an upsert that races another, and two
  requests writing a new document at the same moment would have the second fail with a duplicate
  key. That happens when phones sign in to a new event, each saving its schedule from TBA, so the
  write is tried again once, and replaces the document the other request inserted (#417).
- **Public reads** remove the private fields on the read path: `publicPerformances` has no
  `scouterId` (SEC-8) and `publicEvents` no `joinCode` (SEC-3). The admin reads are separate
  functions, so a caller states which view it serves.
- Tests: `tests/unit/db.test.ts` (T-5).
- **Storing a submission** (#360, `src/submissions/`): the server sets `_id`, `tenantId`,
  `eventId`, `source`, `matchKey` (DV-18), `superseded`, `flag`, `notes: null` and `tags: []`, and
  validates the whole document before it reaches MongoDB. Then it settles the robot's records for
  that match: `superseded` (RT-14a, RT-35), `coverage` (RT-34) and machine flags (RT-36),
  document 06 "v6: submission and sync".

- **Public reads for analysis** (#382, `src/public-data/`): the events by code, an event's current
  performances without scouter ids, and its TBA data (DV-19). Anyone may read them (SEC-1).

- **The migration's runner** (#416, §3): `npm run migrate` reads a season's v5 database and
  writes v6's, insert only, so it can run again.

## 7. The backup file (#449, ST-15)

A backup is one file, named by when it was taken: `spot-backup-2026-12-02T01-15-00Z.json.gz` (UTC,
with `-` for `:` so Windows allows it). It is gzipped relaxed Extended JSON, so dates and ids come
back as they were; `npm run restore` reads the same JSON unzipped, too. `src/backup/backup.ts`
reads and writes it.

```json
{
  "format": "spot-backup",
  "version": 1,
  "createdAt": "2026-12-02T01:15:00.000Z",
  "spot": "6.0.0-alpha.0",
  "database": "spot",
  "counts": { "events": 4, "teamMatchPerformances": 2172, "...": 0 },
  "collections": { "events": [{ "_id": "...", "...": "..." }], "...": [] }
}
```

- **`collections`** has every collection SPOT keeps (§6, `COLLECTIONS`), each document whole, in
  `_id` order. Nothing is left out: the records, deleted records, schedules, TBA copies, scouters
  with their names, sessions, assignments and settings.
- **`database`** is the database's name, never its address, which holds the password.
- **`version`** rises when the file's shape changes; a SPOT refuses a version it doesn't read, and
  a collection it doesn't know.
- **A restore** checks every document against the current data model before writing any. The data
  model changes only by adding (§6), so a backup from an older SPOT fits a newer one.

## 8. Comparing a parallel run (#484)

Before the cutover, Phase 6 compares v6 with the legacy app's data: the rehearsal (#485) scouts
ten 2025 matches on v6, against 2025's real records (document 17). `npm run parallel:compare`
says, robot by robot, what each has, and whether v6 lost data (`src/parallel/compare.ts`):

```sh
npm run parallel:compare -- --event 2027ilch_practice           # each app's database
# The rehearsal (#485): ten 2025 matches scouted on v6, against 2025's real records.
npm run parallel:compare -- --event 2025ilch_rehearsal --legacy-event 2025ilch_official \
  --config config/demo --matches 40-49 \
  --performances tools/oracle/fixtures/db/2025Reefscape.teamMatchPerformances.json \
  --events tools/oracle/fixtures/db/2025Reefscape.events.json
```

It reads the legacy app's database at `V5_MONGODB_URI`, or a `mongoexport` of it, and v6's
database at `MONGODB_URI`, or a backup file (§7). It changes neither. `--legacy-event` names the
event when the two apps' codes differ. The legacy records go through the migration's transforms
(§3) in memory, so both sides have v6's shape. The legacy app can be v5, or `v4.2.0`, the 2025
app, whose records already name their event by id.

**v6 lost data** (decided 2026-12-09) when either:

- a match and robot the legacy app has a record for has none in v6, and an admin didn't delete it
  there (DV-20); or
- a v6 scouter finished a robot's match and no record of it reached v6's server. That scouter is
  a holder (DV-16) who was neither released nor taken back, and who stopped holding the robot.

The command then exits 1. A robot still held when the data was read is listed but not counted, so
run it after the last match. A robot missing from the legacy app's data is the legacy app's loss,
not v6's.

**Shown, but not deciding it:**

- each record both apps have, button by button: the count of each action on each side;
- each team's analysis values, side by side, from the season's pipeline, with v6's TBA data for
  both sides. Two scouters watching one robot never record exactly the same, so these differ in
  any real run; they show where to look.

The values are compared like with like: v6's records are analyzed as the legacy app would have
stored them, through its shape and back through the migration. A legacy id names an action's
shift only when the scouter had chosen the shift's kind (§2), while v6 always records the shift.
Without this, every game with segments would differ by period for reasons that are not scouting.
Coverage and action counts use v6's records as they are.

**Not compared:**

- v6's playoff records: the legacy app numbers playoffs as more qualifications, so `--matches`
  keeps the comparison to qualifications;
- robots such as 1741B, which the legacy app can't store (BL-308).

The JSON report (`--json`) names scouters by student ID, so it stays out of the repository, like
the migration's folders.

**An event scouted on v6 alone** (#486). Week 0 has no legacy app beside v6 (decided 2026-12-09,
document 17), so `--v6-only` checks an event against what should have been scouted
(`src/parallel/v6-alone.ts`). It needs no legacy data and no configuration:

```sh
npm run parallel:compare -- --v6-only --event 2027abcd_week0
npm run parallel:compare -- --v6-only --event 2027abcd_week0 --backup <file> --matches 1-40
```

- **The reference** (decided 2026-12-09) is TBA's results when the event has them: every
  qualification match TBA has a score breakdown for. Otherwise it is v6's own schedule (the
  matches an admin typed, or TBA's schedule, AD-8) from Qual 1 through the match v6 is on, so an
  event TBA doesn't publish can be checked too. On a playoff, every qualification match counts.
  `--matches` narrows either.
- **Each robot in those matches with no record** is put in one group by v6's assignments (DV-16):
  - a scouter finished it, and no record reached the server: **lost**;
  - a scouter still held it: **lost** too (decided 2026-12-09). The match is over, so its record
    is on a phone, in a QR code nobody scanned, or gone. Run during a match, `--matches` stops
    before the current one;
  - nobody scouted it to the end, never held or released with no replacement: a staffing gap,
    not lost data;
  - an admin deleted its record (DV-20): not lost.
- **Records for a team not in their match**, such as a team typed wrong offline, are listed.

**Tests.** In `parallel-compare`, generated matches stand for both apps: v6's as generated, and
the legacy app's as `toLegacyPerformance` writes them. Each test drops, deletes, changes or adds a
record on one side. In `v6-alone`, TBA's copy and v6's schedule are built from the same matches,
and each test removes, holds, releases or deletes a robot's record. On 2025's and 2026's real
exports, each compared with itself, the command finds every robot in both, and every count and
value the same.
