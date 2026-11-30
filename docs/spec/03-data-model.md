# 03 — Data Model

> **v6.** This document describes what SPOT v5 stores. The v6 documents, the reasons they
> differ, and the migration are in [21-data-model-v2.md](21-data-model-v2.md); the DM-\*
> requirements below still apply unless that document says otherwise.

## MongoDB collections

### `teamMatchPerformances` (model `TeamMatchPerformance`)

```jsonc
{
  "_id": ObjectId,
  "timestamp": Number,        // Date.now() at submission (client clock)
  "clientVersion": String,    // config.VERSION at time of scouting (e.g. "1.0")
  "scouterId": String,        // v5: firstName+lastName concatenated, or "qrcode" for scanned TMPs
                              // v6: the scouter's student ID (SEC-6); names live in `scouters`
  "robotNumber": Number,      // FRC team number scouted (e.g. 3061); v6: `team`, a String key such as "3061" or "2338B" (DM-1a)
  "matchNumber": Number,      // SPOT linear match number (see "Match numbering")
  "eventNumber": ObjectId,    // _id of the events document (stored as ObjectId; clients send hex string)
  "matchId": String,          // "<matchNumber>-<robotNumber>-<scouterId>-<matchId_rand>"
  "matchId_rand": String,     // random 32-bit integer rendered in base 32
  "flagged": Boolean,         // default false; set from Edit page
  "actionQueue": [
    { "id": String, "ts": Number, "other": { /* e.g. "pos": {"x": 0-100, "y": 0-100} */ } }
  ]
}
```

- **DM-1a** **[decided 2026-09-17, revised 2026-11-19 for BL-308]** A robot is identified by
  its **team key**, a **String** on every path: the FRC team number, plus an optional capital
  letter for a team's second robot at an off-season event (`"3061"`, `"2338B"`; pattern
  `^[1-9][0-9]{0,4}[A-Z]?$`). It is The Blue Alliance's `team_key` without the `frc` prefix.
  v6 renames the field from `robotNumber` to `team`. TBA keys, FIRST API numbers and manual
  schedule entries are all normalized on ingest by one function (`toTeamKey` in
  `src/data/team.ts`), keys are compared as strings, and lists sort by number then suffix;
  nothing may rely on `==` coercion (resolves D-7, F-14's root cause). The first decision was
  a Number, which cannot represent `2338B`; v5 typed the field as a Number too, and a B team
  at an off-season event broke the analysis page until its data was deleted (issue #308).
- **DM-1b** **[decided 2026-09-17]** A missing value is **`null`**, everywhere, in every
  pipeline output and every stored document. Legacy mixes `NaN`, `null`, `"N/A"` and
  `undefined`; modules render `null` as "No Data" (resolves D-7a). The oracle golden files
  record the legacy mixture, so this is a deliberate divergence to note per defect when the
  engine lands.
- **DM-1** `matchId` is the client-side uniqueness key (IndexedDB key path, sync de-dup).
  `matchId_rand` is the server-side de-dup key for QR submissions.
- **DM-2** QR-decoded TMPs use `scouterId = "qrcode"`, so the socket sync also checks whether
  `<match>-<robot>-qrcode-<rand>` already exists before requesting a client's TMP.
- **DM-3** `ts` is **milliseconds of match time remaining** when the button was pressed
  (counts down from `timing.totalTime`), clamped to ≥ 0 on submit. Actions recorded before
  the timer starts have `ts = totalTime`. **[A-33]** Counting down is the accustomed model;
  keep it unless there is a strong reason to change.
- **DM-4** `other` is free-form per action. The only built-in producer is the `position` /
  `constantPosition` executables writing `other.pos = {x, y}` as integer percentages of the
  field image (origin top-left).
- **DM-5** Client-only fields never persisted: `baseId` (the un-prefixed button id) and
  `temp` (actions removed before submit, e.g. `startGame`, `teleopActive`).

**[A-2]** A one-time migration of existing data is acceptable, and leaving old seasons behind
is acceptable; the rewrite may restructure this schema. Reserve fields for backlog hooks:
`notes` (BL-35), `tags` (BL-193), `flag: { flagged, reason, source }` (BL-208), and omit
per-action `_id`s (BL-31).

- **DM-5a** **[decided 2026-09-17]** Each action also carries the `phase` and `segment` it was
  recorded in; the legacy composite id stays derivable as prefix + id (document 20 §2.1). The
  migration splits existing ids such as `teleopTransitionStoring` using the same derivation.

### `events` (model `Event`)

```jsonc
{ "_id": ObjectId, "code": String }   // e.g. "2026mnwi_official"
// v6 adds the write-gating join code (SEC-2/SEC-3):
// { ..., "joinCode": String, "joinCodeRotatedAt": Number }
```

- **DM-6** Event codes are `<TBA event key>_<label>`; the TBA key is recovered with
  `code.split("_")[0]` wherever an event-scoped TBA call is needed.
- **DM-7** `config.EVENT_NUMBER` holds the hex `_id` of the active event. All new TMPs carry it;
  the default dataset endpoint filters by it.
- **DM-7a** **[decided 2026-09-17]** The event document also holds the per-event **join code** (named the event code until 2026-11-24)
  that gates writes (SEC-2). It is shown to admins, rotatable, and never included in a public
  read response (SEC-3).

### `scouters` (v6, required by SEC-6)

```jsonc
{
  "_id": String,            // student ID, as entered at sign-in; also the TMP `scouterId`
  "displayName": String,    // full name, shown to admins only (SEC-8)
  "aliases": [String],      // ids merged into this record by an admin
  "createdOffline": Boolean // record was created on a device before it reached the server
}
```

- **DM-7b** Performances reference the id only. The display name is resolved at read time, so
  merging or correcting a record never rewrites stored performances (SEC-6).
- **DM-7c** Public read responses MUST project every scouter field out (SEC-8). This is a
  read-path filter, not a flag on the document.
- **DM-7d** A record may be created on a device at a fully offline event and synced later
  (SEC-7), so the identifier cannot come from a server-side sequence. The student ID satisfies
  this by construction.
- **DM-7e** This collection also satisfies the dataset hook BL-195 (per-scouter accuracy).

### Tenant scoping (reserved)

- **DM-7f** **[decided 2026-09-17]** Every document that belongs to a team's data set carries a
  `tenantId` from the start, even though v6 ships single-tenant with a single value. Reserving
  the field now avoids migrating live scouting data later, which is the expensive moment to
  discover it is missing (BL-197). Indexes include it as the leading key so a future hosted
  instance does not need them rebuilt.

### Migration scope

- **DM-7g** **[decided 2026-09-17]** The v5 to v6 migration covers the **2025 and 2026 seasons
  only**. Earlier seasons are left on v5 (permitted by answer 2). Both migrated seasons are
  what the behavioral oracle baselines against, so the migration is verified by re-running the
  oracle against migrated data rather than by inspection.

## Match numbering and match objects

Everywhere the app handles a schedule, a match is:

```jsonc
{ "number": Number, "match_string": String, "robots": { "red": [ids], "blue": [ids] } }
```

- **DM-8** TBA source: `number` is made linear across levels — qualification matches keep their
  number; `ef`, `qf`, `sf`, `f` matches are offset by the count of all preceding levels
  (order `qm, ef, qf, sf, f`). `match_string` is the TBA key; robot ids are strings with the
  `frc` prefix stripped. Sorted ascending by `number`.
- **DM-9** FMS practice source (used only when TBA returns nothing and FMS credentials exist):
  `number` = practice match number, `match_string` = `<TBA_EVENT_KEY>_pm<N>`, robots are
  numbers (station names containing "Red" → red).
- **DM-10** Manual source: `number` = 1..N, `match_string` = `2023temp_q<N>`, robots are the
  strings typed in (default `"0"`).
- **NOTE** Mixed string/number robot ids exist; comparisons in the code use `==` or `String()`.
  A rewrite should normalize to one type.

## Scouter (server in-memory, per socket)

```jsonc
{
  "timestamp": Number,          // connection time; used as the admin UI key
  "state": {
    "status": 0|1|2|3|4,        // NEW, WAITING, SCOUTING, COMPLETE, DISCONNECTED_BY_ADMIN
    "connected": Boolean,
    "offlineMode": Boolean,     // false once connected
    "scouterId": String,
    "robotNumber": String|Number,
    "matchNumber": Number
  }
}
```

## Client-side storage

| Store                                             | Key       | Content                                                                                                                                                            |
| ------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| IndexedDB `development2` / store `development2`   | `matchId` | Unsynced TMPs from the scouting page                                                                                                                               |
| `localStorage.firstName`, `localStorage.lastName` | —         | Prefill for the sign-in form                                                                                                                                       |
| `localStorage.theme`                              | —         | `light` or `dark`                                                                                                                                                  |
| `localStorage.teamMatchPerformances`              | —         | JSON array of JSON-string TMPs cached by the QR scanner page when the server was unreachable; merged into analysis/edit datasets and re-synced by the scanner page |
| Service worker cache `scouting-cache-v1`          | URL       | Pre-cached assets and API responses (see document 02)                                                                                                              |

## Server in-memory state

| State                                           | Owner         | Lifetime                                                                                                                                            |
| ----------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ScoutingSync.scouters[]`, `ScoutingSync.match` | scouting-sync | Process lifetime; disconnected scouters pruned 60 s after disconnect                                                                                |
| `schedule[]`, `tempTeams[]`                     | schedule API  | Process lifetime; lost on restart (manual schedule is not persisted)                                                                                |
| `tbaResults`, `tbaOPRResults` + fetch times     | analysis API  | 5-minute cache, shared across events (**NOTE**: cache is not keyed by event, so switching events within 5 minutes can serve the wrong event's data) |
| `previousMatchIDRand`                           | qrscanner API | Last QR-submitted TMP for the Undo endpoint                                                                                                         |
| `executablesOutput`, `modulesStyleOutput`       | bundle routes | Cached after first request                                                                                                                          |

## Analysis dataset (client-side, produced by the pipeline)

```jsonc
{
  "tmps": [ TMP & derived paths ... ],
  "teams": { "3061": { /* derived paths */ }, ... }
}
```

Before transformers run, the client:

- **DM-11** Appends synthetic actions to each TMP from TBA qualification score breakdowns:
  for the robot's alliance slot `N`, every breakdown key starting with `auto` or `endGame` and
  ending with `N` yields `{ id: "<keyWithoutN>_<value>", ts: 0 }` (e.g.
  `endGameTowerRobot_Level2`, `autoTowerRobot_Level1`). Only the first matching key per
  category is used.
- **DM-12** Creates an empty team object for every distinct `robotNumber` in the TMPs.
- **DM-13** Sets `teams[t].opr.<oprString>` for each configured `TBA_OPR_STRINGS` value from the
  COPR response (`{ "<copr name>": { "frc3061": value } }`).
  **v6 (decided 2026-11-20, #315; `src/analysis/enrichment/tba.ts`):**

- **DM-11a** The prefixes are configuration (CS-12), and each names the phase its actions belong
  to (`{ "prefix": "endGame", "phase": "endgame" }`), so period filters and grouping treat them
  like recorded actions. `ts` stays 0, because TBA gives no time. Every key with a prefix and
  the robot's slot is used, not only the first; the 2025 and 2026 breakdowns have one per
  prefix and slot, so the results agree. Team keys are matched with `toTeamKey`, so `frc2338B`
  finds the B robot (BL-308). Only qualification matches are read.
- **DM-11b** `countActions(all)` starts the configured `knownIds` and every score-breakdown id TBA
  reports anywhere at the event at 0, so a count means "how often" in every match and a team
  average is a rate. v5 got the same effect for 2026 from ids listed in a hidden layout layer
  (F-4), which missed the `_None` results. Without TBA data nothing is started at 0: an unknown
  result is No Data, not "did not happen".
- **DM-13a** Component OPRs come from `enrichment.tba.componentOprs`, are matched by team key,
  and are `null` when TBA has none or there is no TBA data (DM-1b).
- **DM-11c** Enrichment is a pure function of the stored performances, the configuration and TBA
  responses the page fetched (or cached, OF-3); it fetches nothing itself (ADR 0005).

- **DM-14** After transformers, appends `manual.tmps` (with `manual: true`) and sets
  `teams[t].manual.<path>` from `manual.teams` (both currently empty JSON files). **v6: dropped**
  (decided 2026-11-26, #345). Both files shipped empty, no one recalled using them, and the
  engine needs no hook. v6 has no form to type a match in: a match scouted on a phone arrives as a
  performance, sent or scanned from its QR code (#411), and the edit page corrects a record's
  match or team (#414), so each is analyzed like any other.

**[A-34]** The TBA score-breakdown mapping (DM-11) must be configurable per season (which keys
to import and how to name them); today it imports every `auto*`/`endGame*` key by convention.
**[A-13, revised 2026-09-17]** The `manual/*.json` hooks serve the server self-calls **and**
offline operation: `/analysis/api/manual` is precached so the pipeline can run without the
server (document 18). Any replacement must keep every pipeline input cacheable. **v6:** the hooks
are dropped (DM-14), and the server no longer calls itself (#382, #90).
**BL-195** The dataset should be able to carry a third top-level collection, `scouters`.

Well-known derived paths produced by the default pipeline and consumed by modules/CSV:
`counts.*`, `scores.*`, `cycle.*` (tmp), `cycles.*` (team), `averages.*`, `averageScores.*`,
`aggregatedActions`, `standardDeviation`, `opr.*`, `manual.*` (v5 only, DM-14), `zoneActionRating`,
`zoneActionRatingAverages`, `disabledCounts`, `averageTimes.*`, `actionTimes.*`.

## QR-code payload (binary, base64, error correction M)

Bit layout (all big-endian binary strings, packed into bytes then base64):

| Field               | Bits    | Encoding                                                                                                                                                                                              |
| ------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| clientVersion major | 8       | integer                                                                                                                                                                                               |
| clientVersion minor | 8       | integer                                                                                                                                                                                               |
| eventNumber         | 96      | 24-hex-char ObjectId split into three 8-hex-char chunks, each as a 32-bit integer                                                                                                                     |
| matchNumber         | 8       | integer (max 255)                                                                                                                                                                                     |
| robotNumber         | 16      | integer (max 65535)                                                                                                                                                                                   |
| matchId_rand        | 64      | base-32 string parsed as integer                                                                                                                                                                      |
| actions             | 40 each | per `qr.json` `ACTION_SCHEMA`: `id` 8 bits (index into the enumeration of unique button ids in `match-scouting.json`, in first-appearance order across flattened layers; max index 254), `ts` 32 bits |
| terminator          | 8       | `11111111`                                                                                                                                                                                            |

- **DM-15** Header is exactly 200 bits; the decoder slices `bits[0:200]` then reads actions
  until an action whose first 8 bits are all ones.
- **DM-15a** **[decided 2026-09-17]** The v6 header adds a **16-bit configuration fingerprint**,
  a truncated hash of the derived known-action-id list. An action id is an index into that list
  (document 20 CS-14), so editing the configuration reshuffles it and a code generated before
  the edit would decode to the wrong action. The scanner compares the fingerprint and refuses a
  mismatch with a clear message rather than importing wrong data. Cost is two bytes once per
  payload: a 60-action match is about 385 bytes, so this is well under one percent.
- **DM-15c** **[decided 2026-11-19, BL-308]** The v6 header encodes the team key as its
  number in 16 bits followed by its suffix in 8 bits (the letter's ASCII code, `0` for none),
  replacing the 16-bit `robotNumber`. One byte per payload buys B robots; team numbers above
  65535 cannot be encoded, which the encoder refuses explicitly.
- **DM-15b** If payload size becomes tight, `ts` is the place to save: match time remaining
  needs 18 bits, not the 32 the legacy layout uses, which is 14 bits back on **every** action.
  That is a `qr.json` setting, not a schema change.
- **DM-16** The decoder reconstructs `timestamp = Date.now()`, `scouterId = "qrcode"`,
  `matchId = "<match>-<robot>-qrcode-<rand>"`, `eventNumber` as the concatenation of the three
  hex chunks, and `matchNumber`/`robotNumber` as strings.
- **NOTE** The encoder pads the `ts` field to 32 bits but does not enforce the decoder's
  assumption that `id` is the first field; `qr.json` must keep `id` first. `other` (position)
  data is not encoded. Ids not present in the config enumeration cannot be encoded.

### v6 payload (#358, decided 2026-11-24)

The v6 code replaces the layout above. It is read by `src/qr/codec.ts`, on the scanner page
(`/admin/scanner`, #411; document 07).

- **DM-15d** **The layout is derived from `match-scouting.json`; there is no `qr.json`**
  (maintainer, 2026-11-24). An action is a **button number**, the number of the **period** it was
  recorded in, and its **time** (CS-14 as revised by CS-16), each in the fewest bits that number
  them: buttons are the action buttons and `extraActionIds`, sorted; periods are before the
  match, each phase, and each segment at each repeat index with no kind or each kind; times run
  from 0 to the match length. 2026 needs 6, 5 and 18 bits; 2025 needs 6, 2 and 18. Students set
  nothing, and rearranging buttons on the screen changes nothing.
- **DM-15a (revised)** The 16-bit fingerprint is taken over that layout (the sorted buttons, the
  periods and the match length), so it changes when a button or period is added, removed or
  renamed, and the decoder refuses a code from another configuration with a message.
- **DM-15e** **Positions are encoded** (maintainer, 2026-11-24): a flag on every action, then x
  and y in 7 bits each when set (whole percentages, SC-32). v5 left them out, so heatmaps lost
  every QR-scanned match. Anything else in `other` cannot be carried, and the encoder refuses it;
  extension executables record nothing (document 05 SC-38, #362), so only a position reaches it.
- **DM-15f** **Text and size.** The bits, padded to whole bytes, are written as Base45 (RFC 9285)
  and drawn in the QR alphanumeric mode at error correction M: about 3% over raw bytes, against
  33% for v5's base64, and text any scanner returns unchanged. One code holds at most 2260 bytes
  (version 40); the encoder refuses a larger match and says to sync it instead. The largest real
  2026 match, 68 actions with 8 positions, is 307 bytes: QR version 13, 69 modules a side. A 2026
  code holds 592 actions, or 404 with positions.

Header, in order: payload format 8 (1) · fingerprint 16 · client version major, minor and patch,
8 each · event id 96 · level 1 (DV-17) · match number 10 · team number 16 and suffix 8 (DM-15c) ·
nonce length 4 and value 63 (base 36, DV-18) · submitted at 42 (epoch ms; RT-14a needs the
scouter's time, not the scan's) · coverage 1 (RT-34) · action count 10. Then each action: button,
period, time, position flag, and x and y when the flag is set.

- **DM-16 (v6)** A decoded performance is `source: "qr"` with `scouterId: null` (DV-5), keeps the
  device's nonce and its `matchKey` (DV-18), so a later sync of the same record is a duplicate,
  and keeps the submission time and coverage. The client version keeps major.minor.patch only.
  Notes and tags are not carried; they are not recorded yet (BL-35, BL-193), and adding them
  raises the payload format.

## Config file data contracts

See document 04 for the full schema of each configuration file.
