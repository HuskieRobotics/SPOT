# 12 — Rewrite Notes: Quirks, Bugs, Dead Code, Decisions, and Test Plan

This document collects everything a rewrite should consciously keep, fix, or decide. Items
labelled **keep** are behaviors users rely on even if odd; **fix** are defects; **decide**
are open design choices.

## Behaviors to keep even though they look odd

Numbered Q-1 to Q-8 (quirks) since 2026-11-21; they were K-1 to K-8, which document 17's gate K
also uses. Each ends with what v6 does (audited in document 23).

- **Q-1** Action ids are composed at runtime from the phase/shift display text (SC-23). Pipelines
  and modules reference those composite ids; any change to the prefixing scheme breaks every
  config. **v6: replaced** by CS-16 (2026-11-19). An action stores the button id and its period;
  the converter rewrote the 2026 pipeline into that form (#320).
- **Q-2** Temp actions (`startGame`, `teleopActive`, `teleopInactive`) never leave the client but
  count toward the undo guard (`minOfQueueLength`) and the last-actions readout. **v6: kept.**
  A `none` press and the start are entries in the session's queue, counted by the undo guard and
  shown in the readout, and record no action (document 05 SC-23 and SC-24, v6).
- **Q-3** `ts` counts **down** (milliseconds remaining). `cycle.timeDifferential = start.ts - end.ts`
  is therefore positive. TBA-derived synthetic actions use `ts = 0`. **v6: kept** (DM-3, A-33,
  DM-11a).
- **Q-4** `countActions(all)` seeds zeros for every id in `match-scouting.json` and adds unknown
  ids on the fly; the hidden catalog layer is how configs make composite ids "known". **v6:**
  every action button starts at 0 and unknown ids are still counted; TBA results start at 0
  from `knownIds` and the event's reports (DM-11b); there is no catalog layer (CS-5).
- **Q-5** A team appears in the analysis sidebar only if it is both in the dataset and in the
  TBA/manual team list. **v6:** every team with data is listed, by number when TBA has no
  nickname for it (AN-12, A-37, #382).
- **Q-6** In demo mode `syncData` returns `[]`, so scouted data is never uploaded through the
  socket; the client still receives the ack, **clears IndexedDB**, reports "Data Sync
  Complete!", and reloads. Demo scouting data is therefore discarded by design. **v6:** demo
  mode is deployment-level with isolated, resettable data (DM-MODE-1 to 6).
- **Q-7** The setup wizard exits the process after saving; hosting must auto-restart. **v6:
  gone**; settings live in MongoDB and need no restart (ADR 0003).
- **Q-8** Manual schedule and scouter registry are in-memory only. **v6: replaced**; the
  schedule and current match are persisted (D-4) and the registry survives a reload (ADR 0006).

## Defects observed in the current code (fix in a rewrite)

- **F-1** `climbHighlight.reverse` searches the action queue for ids equal to _button_ ids, but
  recorded ids carry a phase prefix, so `.find(...)` can return `undefined` and throw
  (`Cannot read properties of undefined`) when undoing a highlighted button after a prefix is
  active. Match by `baseId` instead.
- **F-2** The tmp variant of `averageArray` does not `return dataset`; using it breaks the
  pipeline.
- **F-3** `finalActionOccurrence` reverses the action array in place, corrupting later
  transformers' view of the queue.
- **F-4** (**evidenced by real data**, see document 17: 32 distinct ids in the 2026mnwi export are
  absent from the config, including `activeShift3*`, un-prefixed `teleop*`, `autoAttemptL1`, and
  TBA `_None` values) The QR id enumeration (8 bits) covers 237 ids in the 2026 config; a few composite ids
  that can occur are not in the catalog (e.g. `autoAttemptL1`, `autoFallL1`,
  `teleopTransitionAttemptClimb`, `activeShift1AttemptClimb`, and `teleop*` ids when the
  shift button is never pressed). Encoding such an id yields `NaN` bits and a corrupt QR
  payload. A rewrite should encode ids by a stable dictionary (or encode strings) and validate.
- **F-5** QR encoder `encodeValue` uses `2**64-1` for `matchId_rand`, exceeding safe integer
  precision; `matchId_rand` is a 32-bit value so 64 bits are wasted but harmless. `matchNumber`
  is capped at 255.
- **F-6** TBA caches (`tbaResults`, `tbaOPRResults`) are global and not keyed by event; the
  `/:eventID` variants can serve another event's data for up to 5 minutes.
- **F-7** `/analysis/api/csv` duplicates every TMP (fetches the dataset via HTTP and again from
  Mongo) and relies on `removeDuplicates` to collapse them; without that transformer all
  averages are unaffected but `countMatches`-style logic and cycle arrays double. **v6:** the
  browser builds the CSV from the dataset the page already has (#388, AN-26a).
- **F-8** `GET /admin/api/enterMatch` in demo mode calls `res.json` twice.
- **F-9** `updateScouters` prune loop uses assignment (`x.timestamp = timestamp`) instead of
  comparison, so it never prunes and mutates the fetched list.
- **F-10** `updateScouterID` is emitted by the client but has no server handler.
- **F-11** `analysis-transformers.json` has duplicate `types`/`ignore` keys.
- **F-12** `tempTeams` de-duplication compares numbers to objects and never de-duplicates.
- **F-13** Google sign-in is wired to a hard-coded client id and `process.env.CLIENT_ID`
  (never set); the feature is non-functional.
- **F-14** `initSidebarToggle.updateButtonLayout` calls `className.equals` (not a function);
  unreachable in practice.
- **F-15** The Edit page ignores QR-cached TMPs (merge commented out) while the analysis page
  merges them; the two views can disagree. **v6 (#411):** the scanner sends what it scans, and
  lists on its own page what waits. The edit page shows what the server holds. Only the scanning
  device's analysis adds what it has not sent, and says how many (AN-8).
- **F-16** Service worker pre-caches CDN URLs (fonts, plotly, unpkg) — install fails entirely if
  any single URL is unreachable at install time.
- **F-17** `Popup` for `connect_error` fires on every reconnect attempt, spamming the UI when
  offline.
- **F-18** `SingleDisplay.formatData` with `wholeMatch` mutates the shared `alliances` array via
  `push("|")` in `setMatchModules`. **v6:** a module's values are plain functions of the teams and
  the dataset that change neither (`src/analysis/modules/values.ts`, #384, and `charts.ts`,
  #385), tested in `modules` and `chart-modules`. Simulate Match gives a `wholeMatch` module the
  other alliance as its own list (#389).
- **F-19** Hard-coded 2026 game constants in the scouting client: `autoPhaseEndTime = 140000`,
  `endgameTime = 30000`, `shiftSwitchInterval = 25000`, shift button ids, `AZone`/`OAZone`
  ids, A-Stop detection, and the half-field coordinate transform in `HeatmapScatterPlot`.
  These violate principle P1 and should move into configuration. **v6:** the fold is the
  heatmap's `coordinateTransform` option (A-20, #386).

- **F-20** The scouter registry is keyed by **connection**, not identity: every socket
  connection pushes a new `Scouter` whose `timestamp` is the admin UI key, and nothing looks
  for an existing entry. A reconnecting scouter therefore appears **twice** in the admin view
  until the stale entry is pruned 60 s after its disconnect. Reported by the maintainer as a
  recurring problem at events.
- **F-21** `assignScouters` removes a robot from the pool only when a **connected** SCOUTING
  scouter holds it. A scouter who drops mid-match releases their robot, so it can be handed to
  someone else, which violates RT-14a (never two scouters on one robot) and means the original
  scouter may be reassigned a different robot when they come back.
- **F-22** The "someone is already scouting" start trigger does not filter on `connected`
  either, so a stale SCOUTING entry keeps auto-starting every waiting scouter for that match
  until pruning removes it.
- **F-23** Client scouting state (`ScoutingSync.state`) is in memory only; just the name is in
  `localStorage`. A page reload or a device restart drops the scouter back to sign-in with no
  way to resume the match they were scouting.
- **F-24** The team variant of `ratio` writes `options.divByZero || "N/A"` when the denominator
  is zero, so a configured `divByZero: 0` (any falsy value) becomes `"N/A"`. The 2022, 2024v2 and
  2025 accuracy ratios all configure 0 and never got it: 24 of the 27 `"N/A"` values in the real
  2025 golden output come from this (21 `algaeAccuracy`, 3 `coralAccuracy`). The tmp variant
  writes the value as configured. Found 2026-11-19.
- **F-25** The time-per-game-piece ratios of 2022 (`timePerBall`), 2024v2 (`timePerNote`) and
  2025 (`timePerGamePiece`) put `divByZero: 150000` beside `options` instead of inside, so v5
  ignored it and wrote `"N/A"` (the other 3 of the 27 in 2025). The Configuration Guide shows
  the same placement. The v1 → v2 converter moves it into `options` (CS-11).

**Decided 2026-11-19 (F-24, F-25):** v6's `ratio` writes `divByZero` exactly as configured,
including `0`, and `null` when it is not set (DM-1b). Converted past seasons keep what their
authors wrote. The value is deliberate: a team that never scores should rank last on accuracy and
on time per game piece, and should count at the bottom when rankings are combined to judge
competitiveness, predict matches or pick alliance partners, rather than drop out as "No Data".

- **F-26** The 2026 pipeline's id lists leave out shooting during inactive shifts, but not
  consistently. `cycle.shootingTime` leaves out `StartShooting` in inactive shifts (195 presses
  in the 2026mnwi export) yet counts `StopShooting` there as an end. `zoneActionRatingGroupings`
  leaves out `StopShooting` and the shooting ratings in inactive shifts. A cycle that started
  in an inactive shift was lost, and its stop went unused.

**Decided 2026-11-20 (F-26, #314):** shooting in an inactive shift counts. In 2026 fuel was
scored only after it worked its way through the hub, which takes time, so teams started shooting
before their hub became active and stopped a little before it became inactive. A scouter cannot
tell whether fuel will score when the timing is tight, so a `StartShooting` press is taken to mean
the scouter expected that fuel to score. The near-boundary data is also fuzzy: of 1,171 teleop
and endgame shooting cycles, 212 (18%) cross a period boundary, and 80 of the 90 that run from
active into inactive stop within 10 s after the switch. Two rules follow:

- The 2026 translation (#320) uses `StartShooting`, `StopShooting` and the shooting ratings in
  every period, and records the difference from v5 as a divergence citing F-26 (`cycles-2026`).
- Transformers that pair actions pair over the whole match, then a period filter keeps a pair
  that starts or ends in the period (document 09 TR-13). Filtering first would break such pairs
  or match a start with a stop from a later shift.

- **F-27** Modules read a missing team value as 0 (`getPath(team, path, 0)` in `Stats` and
  `ColumnDisplay`), so a module naming a path the pipeline never wrote showed 0 for every team,
  ranked them all, and looked like real data. The 2025 configuration v4.2.0 shipped had six such
  values: "Average Coral Misses", "Average Algae Misses", "Average Coral Drops", "Average Algae
  Drops", "Barge Points" and "Expected Barge Points" (docs/spec/20 §4). Found 2026-11-20 (#318).
  **v6:** a missing value is No Data (DM-1b), config:check reports the path (CC-10), and ties
  share a rank (document 09 MO-4).
- **F-28** Pairing queued. v5's `cycle` gave each start the first unused end after it, so a
  start that never got its end (a drop nobody recorded, a mistaken tap, a 2026 auto `Storing`,
  which no rating can end) took the next start's end, and every later cycle in the match moved
  by one. `zoneActionRatingGroupings` did the same with zones, actions and ratings, and paired
  each zone press with a single action although scouters pressed a zone when the robot moved and
  rated several actions there. v5's own 2025 data shows it: 80 coral cycles over 30 s at
  2025ilch, against 10 when nothing queues. Found 2026-11-21 (#320), when the native 2026
  configuration paired over the whole match: storing cycles over 30 s went from v5's 58 to 299.
  **v6 (decided 2026-11-21):** pairing never queues (document 09 TR-15). An end pairs with the
  newest open start, `capacity` (default 1) bounds how many are open, `unendedCount` counts the
  starts that never got an end, and a zone holds until the next zone press. The 2025 and 2026
  oracle comparisons record the differences as divergences; for 2025 a test checks that every
  performance whose cycles differ had a start left without an end.
- **F-29** 2026's configuration named things that did not exist, and nothing said so: v5 showed 0
  or nothing. The pipeline's `actionTime` asked for `attemptClimb`, but the button is
  `AttemptClimb`, so `actionTimes.attemptClimb` was null for all 413 performances. "Attempted Climb
  Level" read `counts.endgameFall`, a catalog id (F-4) that misspells the button `fall`, so its
  Fall bar was always 0. "Auto Fuel OPR" in Team Stats read TBA's `Hub Auto Fuel Count`, which v5's
  OPR strings (CF-3) never asked for. Five match-view modules read points (`averageScores.auto`,
  `teleop`, `endgame`, `total`) that 2026 never scouted, copied from 2025; the match view was off
  that season. Found by config:check (#317, #318).
  **v6 (#392, decided 2026-11-27):** the active 2026 files fix each one: the button's id, the path
  `counts.endgame.fall`, `Hub Auto Fuel Count` among the component OPRs, and no match view, since
  Simulate Match is off for 2026 and its chance of winning needs `averageScores.total`. config:check
  reports no errors in them. The oracle comparison accepts the climb times and the new OPR as
  divergences (`attempt-climb-2026`, `opr-auto-fuel-2026`); the v1 files keep what v5 ran.
- **F-30** v5's field map clamped a tap beside the picture onto its edge (`position.js`). The map
  is drawn whole inside the screen (`object-fit: contain`), so a band beside it takes taps, and
  each was stored as 0 or 100, off the field: 2026's picture has the field from about 12 % to
  91 % down. The heatmap drew them there, below or beside the field's walls. Real data: two of
  3061's Start Shooting taps in match 80 at `2026joh_official`, at `y: 100`.
  **v6 (#432, decided 2026-11-29):** the map ignores a tap beside the picture and keeps waiting
  (SC-32), and the heatmap leaves out a position on the picture's edge, which covers the
  migrated records (document 09, HeatmapScatterPlot).
- **F-31** v5's field map placed the picture in a box `100vh` tall, but worked out the picture's
  top margin from `window.innerHeight` (`position.js`). On a phone whose browser toolbar shows,
  `100vh` is taller than `innerHeight`, so every tap on that device read too far down the
  picture, and taps past the bottom were clamped to 100 (F-30). This is the likely cause of real
  data from one scouter at `2026joh_official`: none of their 104 taps in 18 records is above
  y = 53, half are at 94 or more (everyone's median is 53; the field's bottom wall is at about
  91), and their x values are normal, as are their taps at `2026mnwi_official`. Their spots sat
  off the field on the heatmaps: below it, or above it where the fold turns the far third round.
  **v6:** a tap is measured against the drawn picture's own rectangle (`tapOnMap`, SC-32), so no
  toolbar shifts it. **#434 (decided 2026-11-29):** those positions are removed (AD-26); only the
  heatmap read them.

## Security concerns (all resolved 2026-09-17; see ADR 0004 and 0005)

- **S-1** Everything that reads or writes scouting data is unauthenticated except the admin
  registry/match endpoints and config. **[A-30, A-31]** The server is public and some
  authentication is wanted; at minimum admin must be distinguished from other roles as today.
  **Resolved:** reads stay public by choice (SEC-1); writes need the join code (SEC-2);
  admin actions need the admin password (SEC-4).
- **S-2** The access code is a single shared password compared in plain text and echoed back
  by `/setup/api/config` along with all other secrets. **Resolved:** one shared admin password
  from the environment, never echoed by any endpoint (SEC-4, ADR 0003).
- **S-3** `/setup/api/events` and `/createEventCode` accept an arbitrary MongoDB URL from the
  client and connect to it (SSRF-like). `/setup/api/config` connects to the submitted URL
  before checking anything else once a config exists (it does check the access code first).
  **Resolved:** the browser never supplies a database URL; `MONGODB_URI` is environment-only
  (ADR 0003).
- **S-4** `/admin/restart` lets anyone with the code kill the process; `/qrscanner/api/undo`
  lets anyone delete the last QR submission. **Resolved:** both are admin actions (SEC-5).
- **S-5** `eval` of a server-generated bundle in the CSV route. **Resolved:** CSV is generated
  in the browser from the already-computed dataset (SEC-9, ADR 0005, BL-232), which also fixes
  F-7.

## Security and privacy model (decided 2026-09-17)

Rationale in [ADR 0004](../adr/0004-authentication-and-privacy.md).

- **SEC-1** Reading scouting data MUST NOT require authentication. Team 3061 is an open
  alliance team; the dataset is meant to be shared, including with other teams at an event.
- **SEC-2** Writing scouting data (match submission and QR-scan submission) MUST require a
  **per-event join code** (named the event code until 2026-11-24, renamed so it is not
  mistaken for an event's `code`). The scouter enters it once and the device retains it; it is
  attached to submissions. Its purpose is to keep strangers from polluting the database.
- **SEC-3** The join code MUST be visible to an admin, MUST be rotatable, MUST be stored with
  the event, and MUST NOT appear in any public read response.
- **SEC-4** Admin actions MUST require a single shared admin password supplied in the
  environment (`SPOT_ADMIN_PASSWORD`). No endpoint may echo it. Per-user accounts are out of
  scope.
- **SEC-5** Admin-only actions: flagging, editing and deleting performances; the QR scanner's
  undo; restart; demo mode; the match schedule; settings. Scouting and submitting are never
  admin actions.
- **SEC-6** Scouters MUST be identified by **student ID**, stored on the performance. A
  `scouters` record maps the id to a full name, holds aliases, and supports an admin merge of
  two records. The display name MUST be resolved at read time so a merge never rewrites
  history.
- **SEC-7** Sign-in SHOULD present a roster pick-list rather than a free-text box, cached for
  offline use, with a path to add a scouter who is not on it. A new scouter record's
  identifier MUST be creatable on the device so sign-in works at a fully offline event.
- **SEC-8** Public views MUST NOT expose scouter information: no name, no id, no initials.
  Admin views show full names. The read path filters these fields rather than the documents
  carrying a flag.
- **SEC-9** Credentials MUST be verified when data reaches the server, never as a condition of
  scouting, so an offline device keeps working. Neither the join code nor an admin session may
  expire during an event; assume an event lasts several days and may be entirely offline.
- **SEC-10** Unauthenticated reads mean there is no per-identity rate limiting on the read
  path. Accepted: the failure mode is load, not disclosure.

**How v6 does it (decided 2026-11-24, #352).** Tests: `tests/unit/admin-auth.test.ts` and
`tests/e2e/admin-sign-in.spec.ts`.

- **SEC-4a** Signing in with the admin password gives a cookie, `spot-admin`. It holds only when
  it was issued and when it expires, signed with HMAC-SHA-256 under a key derived from
  `SPOT_ADMIN_PASSWORD` by PBKDF2 (`src/auth/admin-session.ts`). There is no second secret to set
  up, changing the password signs every admin out, and the cookie does not reveal the password.
  It lasts 30 days (SEC-9), is `HttpOnly` and `SameSite=Strict`, and is `Secure` when the request
  came over HTTPS, which behind nginx means the recipe must send `X-Forwarded-Proto`. A wrong
  password waits 500 ms before the answer. With no password set, nobody can sign in, and the
  sign-in page says why.
- **SEC-5a** Admin requests are checked in one place, `src/proxy.ts` (Next 16's name for
  middleware, #120), by one rule: every admin page is under `/admin` and every admin route under
  `/api/admin`, except the sign-in page and `/api/admin/session`. A page without a session goes
  to the sign-in page and returns afterwards; a route gets 401. The check needs no database, so
  proxy does all of it. Admin actions are route handlers, never Server Functions, which proxy
  does not see as routes; a test checks that every page and route under those folders is guarded
  and that `src/` has no Server Functions.
- **SEC-3a** A join code is six characters from an alphabet without look-alikes
  (`ABCDEFGHJKMNPQRSTWXYZ23456789`), made when the event is created and rotated by an admin. A
  submission sends it in the `X-SPOT-Join-Code` header; it is compared ignoring case, spaces
  and dashes. A refusal is 403 with a reason (`missing`, `wrong`, or `no-code` for an event that
  has none) and a message a scouter can act on, and the device keeps the record (SEC-9). The submission route checks it against the event the records were scouted at (#360). Signing in for assignment checks it too (#354), so a stranger
  cannot take robots; scouting with no server never needs it (SEC-9).
- **SEC-6a** **[decided 2026-11-24]** An admin corrects a scouter's name on the admin page's
  roster (#357), for a name misspelled at **I'm not on the list**. Only the `scouters` record
  changes: performances hold the student ID, so no scouting data is rewritten, and devices show
  the new name the next time they read the roster. The admin merge of two scouter records is
  built with the edit page (#414, document 07): the second ID becomes an alias of the first, and
  records keep the ID they were scouted under and show the first's name. A merged ID still signs
  in, as the scouter kept, and adding it again does not undo the merge.
- **SEC-7a** **[decided 2026-11-24, #356]** Sign-in (`/sign-in`, the screen the scouting client
  shows first): the join code once per device, then the scouter's name from the roster,
  searchable, or **I'm not on the list**, which takes a student ID and a full name. The roster is
  the `scouters` collection without records rebuilt from v5 data, whose IDs are old
  concatenated names. The device keeps the roster it last read, so it can sign in offline; a
  scouter added offline is kept on the device and sent with the next connection. A student ID
  already on the roster is never renamed by a device: the server keeps the name and says whose
  ID it is. Signing in to the registry needs a student ID on the roster, or a name to add it.
  What the device remembers (device id, join code, roster, added scouters, who is signed in) is
  in `localStorage`, so a reload or a restart keeps it (RT-26); sign-out keeps the join code.
- **SEC-8a** **[decided 2026-11-24]** The roster is served only with the join code, so scouter
  names are not a public read. Anyone with the code can see the names and student IDs on it,
  which is what signing in by picking a name needs; per-scouter passwords are out of scope
  (ADR 0004).
- **SEC-3b** **[decided 2026-11-24]** The admin page shows the join code as text and as a QR
  code. Scanning it opens SPOT with the code filled in, so scouters need not type it at the start
  of an event. Typing it always works too, for a device without a camera or a scouter who
  prefers to. Rotating the code changes both. **[added 2026-12-02, #445]** On an iPhone, the
  camera opens the link in Safari, which keeps its storage apart from SPOT added to the home
  screen, so a scouter who scouts from the home screen types the code there (checked on a real
  iPhone, 2026-12-02). The Usage Guide says so.

## Dead or vestigial code (safe to drop or restore deliberately)

- `src/checklist/**` (unmounted), `BubbleSheetGraph` module (empty), `flashBorder`/`example`
  executables, `conditionalLayerUndo` (duplicate), `Scouter.sync()`/`syncRequest` (never
  triggered), `express-session`, `qrcode` server dependency, `stuff.json`, `temp.ejs`,
  commented-out match view / auto pick list, `autoPick.js` quicksort helpers (broken but
  unused), `manual/*.json` hooks (empty), `_template2` CommonJS path.

## Design decisions a rewrite must make

- **D-1** Keep the JSON configuration formats byte-compatible (so archived year configs still
  load) or define a versioned successor with a converter. The config files (three in v6:
  `qr.json` went with #358) are the platform's public interface.
- **D-2** Where game-specific behavior currently lives in code (F-19), define configuration
  hooks: phase/shift model, lock rules, alliance-relative buttons, field-map transforms.
- **D-3** Choose a stable, config-independent id encoding for QR payloads. **Resolved
  2026-09-17:** the id stays a compact index into the derived known-id list and the payload
  header carries a 16-bit configuration fingerprint the scanner checks (DM-15a).
- **D-4** Persist the manual schedule and current match (database or file) so restarts and
  multi-instance deployments work. **Resolved 2026-09-17:** the manual schedule is **kept** and
  both it and the current match are persisted in MongoDB. An event with no TBA presence is the
  schedule equivalent of an event with no connectivity, and both must work.
- **D-5** Replace server self-HTTP calls with direct function calls; run the pipeline in one
  shared implementation for both browser and CSV.
- **D-6** Decide whether to restore Simulate Match and Auto Pick List (requires
  `standardDeviation` and `averageScores.total` in the pipeline).
- **D-7** Normalize robot ids to a single type across TBA/FMS/manual sources. **Resolved
  2026-09-17, revised 2026-11-19:** a robot is a **string team key** everywhere (`"3061"`,
  `"2338B"`), in a field named `team` (DM-1a). The first resolution chose a Number, which
  cannot hold the "B" robots off-season events field (BL-308).
- **D-7a** Missing-value representation: legacy output mixes `NaN` (empty averages), `null`
  (weighted averages with no counts), `"N/A"` (team `ratio` divide-by-zero default), and
  `undefined`. The oracle golden files record these per path; the rewrite should pick one
  representation (recommend `null`) and modules should treat it as "No Data".
- **D-8** Consider replacing the marker-based transformer bundling with ES modules and
  explicit registration, while keeping the drop-in-file extension model.
- **D-9** Offline strategy: keep the service worker approach or move to an app-shell with
  explicit data caching; keep IndexedDB buffering and QR fallback either way.
- **D-10** Realtime transport and framework: a Next.js + Tailwind/shadcn rewrite with SSE +
  fetch replacing Socket.IO is under consideration; see document 15 for the message-by-message
  analysis, the conditions (heartbeat, resync on reconnect, session id, kick handling,
  single-instance or shared-store hosting), and the spec items it would change.

## Resolved decisions from maintainer answers (document 14, answered 2026-09-17)

| Decision                                          | Resolution                                                                                                                                                                                                                                                                                                           | Where applied    |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| D-1 config compatibility                          | JSON (or equally accessible) config is required for non-programmers; archived configs not required; documented pipeline structure and best practices should be preserved [A-1, A-3]                                                                                                                                  | 01 P2, 04 CF-12a |
| D-2 game constants in code                        | Move shifts, A-Stop boundary, field orientation, heatmap fold, position lock, filter bands, TBA enrichment mapping into config [A-17, A-18, A-19, A-20, A-21, A-14, A-34]                                                                                                                                            | 04, 05, 08, 09   |
| Extension model                                   | **Decided 2026-09-17:** build-time registry, one import line plus a rebuild; option schema required for every extension; installing needs host filesystem access (ADR 0005)                                                                                                                                          | 15 part 2        |
| CSV export                                        | **Decided 2026-09-17:** generated in the browser from the computed dataset (ADR 0005, BL-232); fixes F-7 and S-5                                                                                                                                                                                                     | 08 AN-25/26      |
| D-3 QR id encoding                                | Replace catalog layer with derived ids [A-23]; composite ids stay compatible [A-22]; actions also carry `phase`/`segment` (doc 20 §2.1). Revised 2026-11-19 by CS-16: composite ids are not stored or analyzed, and the QR encodes a button index plus the period (Phase 2)                                          | 04 CF-9/9a       |
| D-4 persistence of schedule/match                 | Manual schedule low priority; if kept, must match v5's Usage Guide incl. row locks [A-8]                                                                                                                                                                                                                             | 07 AD-25a        |
| D-5 self-HTTP and one pipeline                    | Confirmed; CSV client-side [A-11, BL-232]                                                                                                                                                                                                                                                                            | 08 AN-26a        |
| D-6 restore Simulate Match / Auto Pick            | Yes, toggled by config [A-6, BL-299]                                                                                                                                                                                                                                                                                 | 08               |
| D-7 robot id type                                 | unchanged (normalize)                                                                                                                                                                                                                                                                                                | 03               |
| D-8 extension model                               | Runtime discovery preferred; a code-updating tool acceptable; must remain usable by non-programmers [A-5, A-49]                                                                                                                                                                                                      | 01 P4, 15        |
| D-9 offline                                       | Keep IndexedDB buffering and QR; QR is emergency-only but real (some venues have no connectivity); batch upload when coverage returns [A-25]; add unsynced list BL-93                                                                                                                                                | 05               |
| D-10 stack/transport                              | Next.js, Tailwind, MongoDB preferred [A-4]; 2–3 s latency fine, so polling or SSE [A-50]; EC2 bare Node + nginx + Atlas, GCP easy path [A-48, A-43]                                                                                                                                                                  | 02, 10, 15       |
| Data migration                                    | One-time migration acceptable; old seasons may be left behind [A-2]                                                                                                                                                                                                                                                  | 03               |
| `countActions(all)` unknown ids                   | Keep today's behavior (count ids absent from the config); the oracle harness reports unknown ids found in the 2025 export (decided 2026-09-17)                                                                                                                                                                       | 09, 17           |
| Manual data hooks                                 | Revised [A-13]: they also support offline analysis because `/analysis/api/manual` is a precached pipeline input; keep the property that every pipeline input is cacheable (document 18) **v6: dropped** (DM-14, #345).                                                                                               | 03, 18           |
| Offline operation                                 | Elevated to a first-class requirement with its own document and tests (OF-1 to OF-9, T-8)                                                                                                                                                                                                                            | 18               |
| Duplicate scouting                                | Never two scouters on one robot at once; re-scout replaces earlier data [A-29]                                                                                                                                                                                                                                       | 06 RT-14a        |
| Manual schedule                                   | **Decided 2026-09-17:** kept, and persisted with the current match. An event with no TBA presence matters as much as an event with no connectivity (D-4)                                                                                                                                                             |
| Missing values                                    | **Decided 2026-09-17:** `null` everywhere; modules render "No Data" (D-7a, DM-1b)                                                                                                                                                                                                                                    |
| Migration scope                                   | **Decided 2026-09-17:** 2025 and 2026 seasons only; verified by re-running the oracle against migrated data (DM-7g)                                                                                                                                                                                                  |
| Tenant scoping                                    | **Decided 2026-09-17:** reserve `tenantId` on every document now to avoid migrating live data later (DM-7f, BL-197)                                                                                                                                                                                                  |
| Database per season                               | **Decided 2026-11-29:** one database keeps every season; the data model changes only by adding (NF-11, document 21 §6)                                                                                                                                                                                               |
| Robot id type                                     | **Decided 2026-09-17, revised 2026-11-19:** a string team key such as `"3061"` or `"2338B"`, stored and compared as a string (D-7, DM-1a, BL-308)                                                                                                                                                                    |
| QR id stability                                   | **Decided 2026-09-17:** 16-bit configuration fingerprint in the payload header; the scanner refuses a mismatch (D-3, DM-15a)                                                                                                                                                                                         |
| Demo mode                                         | **Captured 2026-09-17:** kept as a product requirement (zero-install evaluation), deployment-level only, with isolated and resettable data (DM-MODE-1..6, document 01). **Built 2026-11-29 (#374):** its own server and database, a generated event, visitors let in at once and look-only admin pages (document 01) |
| Schedule sources                                  | **Decided 2026-09-17:** TBA only, with the manual schedule as the fallback for events with no TBA presence; the FIRST API practice fallback is dropped (RT-23a, A-9)                                                                                                                                                 |
| Active event naming                               | **Decided 2026-09-17:** `EVENT_NUMBER` becomes `activeEventId` in settings; every user-facing surface selects an event by its `code` (DV-12)                                                                                                                                                                         |
| Node version                                      | **Decided 2026-09-17:** Node 24 and nothing older, set by what school computers run (NF-12)                                                                                                                                                                                                                          |
| Start rules                                       | **Decided 2026-09-17:** admin force-start (scoped to the current match) plus a configurable quorum, default six; "someone else started" defaults off (RT-12a, ADR 0006)                                                                                                                                              |
| Replacing a dropped scouter                       | **Decided 2026-09-17:** admins release an assignment explicitly; a released scouter never resumes it; a mid-match replacement is marked partial (RT-31..35)                                                                                                                                                          |
| Scouter sessions                                  | **Decided 2026-09-17:** registry keyed by student ID, one entry per scouter, assignment retained across a disconnect, state survives a reload (RT-24..30, ADR 0006)                                                                                                                                                  |
| Admins                                            | 2–3 concurrent admins; start rule configurable [A-28, BL-33, BL-34]                                                                                                                                                                                                                                                  | 06 RT-14b        |
| Google sign-in, checklist, FMS, AMI/Glitch/Render | Dropped [A-7, A-9, A-10, A-44]                                                                                                                                                                                                                                                                                       | 01, 07, 10       |
| Flagging                                          | Manual flag = re-scout needed; analysis warns; auto-flag later [A-12, BL-208]                                                                                                                                                                                                                                        | 07, 08           |
| Timestamps                                        | Keep countdown [A-33]                                                                                                                                                                                                                                                                                                | 03 DM-3          |
| Units                                             | Milliseconds only [A-40]; `startAction`/`endAction` only [A-41]                                                                                                                                                                                                                                                      | 04               |
| Accessibility / branding                          | Accessibility required, no localization [A-46]; keep name and logo, palette free [A-47]                                                                                                                                                                                                                              | 02 NF-9/10       |
| Testing data                                      | Real past-season dump can be provided, but a synthetic generator is required for preseason verification [A-45]                                                                                                                                                                                                       | T-4 below        |
| Security                                          | **Decided 2026-09-17:** public reads, join code for writes, one shared admin password, student-id scouters, no scouter data in public views (SEC-1..10, ADR 0004)                                                                                                                                                    | S-1/S-2          |

**R-32 Recommendation for a secure yet easy first-run workflow [A-32]:** do not accept a
database URL from the browser. Provide `MONGODB_URI` and `SPOT_ADMIN_PASSWORD` (or an
initial setup token printed to the server log on first boot) as environment variables or a
`.env` file, which the deploy recipes for EC2 and Cloud Run both set. The web wizard then only
edits non-secret settings (event, TBA key stored in the database but never echoed back after
save, OPR keys, toggles) after the admin logs in with the password, and writes them to
MongoDB so no restart is needed. Secrets are write-only in the UI (shown as "set" / "not
set"). This keeps the "visit the URL and fill a form" experience while closing S-2 and S-3.
**Decided 2026-11-29 (#413):** the TBA key stays in the environment with the other secrets, so the
settings page edits nothing and shows each secret as set or not set (document 10, "v6: first run
and the settings page").

**R-35 Explanation for question 35 [A-35]:** `TBA_OPR_STRINGS` are the names of TBA
"component OPR" statistics (for example `Hub Total Fuel Count`) that the analysis page
attaches to each team as `opr.<name>`. Today the wizard shows a screenshot of the available
names and free-text boxes; the suggestion was to fetch the list from TBA
(`/event/{key}/coprs`) and offer a multi-select. Treat as a small usability improvement.

## Backlog from GitHub issues

Document 16 classifies all 41 open issues. Items marked **core** there are part of the
rewrite scope; items marked **next** must have their design hooks reserved (dataset
`scouters` collection, TMP `notes`/`tags`/flag metadata, pit-scouting document, tenant
scoping, telemetry toggle).

## Automated testing requirements (added 2026-09-16)

The current repository has no automated tests; every pull request is verified by hand
against the System Test Plan below. The rewrite MUST replace that with an automated suite so
that a new feature can be verified not to break existing behavior. Requirements:

- **T-1** Tests run in CI on every pull request and must pass before merge; a local
  single-command run (`npm test`) executes the fast layers, and a second command runs the
  end-to-end layer. **[added 2026-12-02, #445]** CI's job may run 30 minutes. A run takes about
  8, but Ubuntu's package mirror has taken up to 14 to install the browsers' system libraries,
  and a run cancelled at the limit uploads no screenshots (`.github/workflows/ci.yml`).
- **T-2** Unit tests (fast, no browser, no database) cover the pure logic that carries the
  platform's behavioral contract:
  - every transformer in document 09 (options, edge cases: empty TMPs, missing paths,
    divide-by-zero, duplicate TMPs, cycles with unmatched starts/ends);
  - `getPath`/`setPath`;
  - action-id composition from phase/shift text (SC-23) and the shift state machine (SC-22);
  - the undo rules (SC-24) and layer-history stack (these three: `scouting-session`, #322);
  - QR encode/decode round-trip for every id in the catalog and rejection of unknown ids
    (document 03);
  - the robot assignment algorithm and start rules (RT-9 to RT-13), including disconnects
    and duplicates;
  - TBA/FMS/manual schedule normalization (DM-8 to DM-10) and the linear match numbering;
  - TBA score-breakdown enrichment (DM-11) and OPR attachment (DM-13);
  - Filter Teams predicate rules (AN-21) and Stats/ColumnDisplay ranking (MO-4);
  - CSV column generation (AN-26).
- **T-3** Configuration validation tests load the 2026 configuration and every archived
  year configuration in `config/` and assert they parse, reference only known executables,
  transformers, and modules, and that every id referenced by the pipeline and modules exists
  in the corresponding `match-scouting.json` catalog (this would have caught F-4).
  `npm run config:check` (#317, docs/spec/20 §4) runs these checks for students, and
  `tests/unit/config-check.test.ts` runs it on every converted season. It also runs the pipeline
  on generated matches, which catches what the files alone cannot: a path no entry writes, a
  module path the pipeline never writes, a value empty for everyone, and a ranking a team that
  never did anything drops out of (`tests/unit/config-check-generated.test.ts`).
- **T-4** Golden-dataset regression tests run the full pipeline on a fixed set of recorded
  TMPs (real or synthetic, checked into the repo). **[A-45]** A real past-season dump can be
  provided, but because features must be verified before any matches of a new season exist,
  the suite MUST include a **synthetic TMP generator** driven by a `match-scouting.json`
  (random but rule-respecting action queues), and golden expectations for it and compare the derived `counts`,
  `scores`, `cycles`, `averages`, and `averageScores` against stored expected output, so any
  change to a transformer that alters results is visible in the diff. Met for 2025 (#319) and
  2026 (#320): the engine matches all four golden sets entry by entry, 2026 through the
  translation table generated from its configuration's prefixes, and
  `tests/unit/oracle-compare.test.ts` pins how many values each reviewed divergence accepts
  (`tools/oracle/README.md`). In the browser, `tests/e2e/oracle.spec.ts` (#392) checks the team
  view of three teams at each real event: every value its Stats show is the golden one, or a
  reviewed divergence accepts the difference.
- **T-5** API/integration tests exercise every endpoint in document 11 against an ephemeral
  MongoDB (in-memory server or a container): auth status codes, demo-mode behavior, TMP
  de-duplication on sync and QR submission, flag/delete, event-scoped datasets, and setup
  validation, with TBA/FMS calls stubbed.
- **T-6** Realtime tests drive the scouter session protocol (document 06, or its SSE
  replacement from document 15) with simulated clients: sign-in, assignment, quorum
  auto-start, admin force-start, kick, disconnect pruning, and resync after reconnect.
- **T-6a** Reconnection tests are their own suite because this is where events go wrong
  (F-20 to F-23, RT-24 to RT-30): a scouter who drops and returns keeps **one** registry entry
  and the **same** robot; their robot is never offered to anyone else while they are away; a
  page reload resumes the same assignment; a scouter who was scouting comes back scouting; a
  stale entry never triggers a start; and buffered performances survive the round trip. Also
  the replacement path (RT-31 to RT-35): an admin releases a disconnected scouter's robot
  before the match, someone else takes it, and the original scouter reconnecting does **not**
  get it back; a late submission from the released scouter does not overwrite the
  replacement's record; and the resulting performance comes back auto-flagged (RT-36). v6:
  the registry's rules are unit-tested in `registry.test.ts` and `submission.test.ts`, and
  `tests/e2e/acceptance.spec.ts` (#363) plays both paths with phones and an admin page in a
  browser, checking what MongoDB stores. A scouter who drops mid-match keeps one card and the
  same robot, and the presses made while away arrive in one record. A robot released while its
  scouter is away goes to a replacement; the original returns to waiting with another robot; their
  late record is kept superseded, and the replacement's is flagged.
- **T-7** End-to-end browser tests (for example Playwright, mobile viewport) cover the
  critical user journeys once each: scout a full match and submit online; scout offline and
  produce a QR code, then scan it on the scanner page; admin selects a match and assigns
  scouters; analysis loads a team, the bubble graph, and Filter Teams; edit page flags and
  deletes a TMP; setup wizard saves a configuration. The manual plan below is the source of
  these journeys. v6: the scouting journeys are built (Phase 2). They run on Chromium, and the
  scouting journey and signing in also on WebKit, Safari's engine, as an iPhone 15 (#443).
  Playwright's WebKit can't load a page from a service worker offline, so an iPhone's offline
  journey is checked by hand on a real one.
  `tests/e2e/scouting-client.spec.ts` scouts a full match on a phone held sideways and submits it
  online, and makes a QR code offline;
  `tests/e2e/admin-page.spec.ts` has an admin select a match and assign scouters;
  `tests/e2e/acceptance.spec.ts` (#363) runs both together and checks MongoDB. The analysis
  journey is built (Phase 3): `tests/e2e/analysis.spec.ts` chooses an event, finds a team and
  opens it on the oracle's migrated events (#383), and draws the bubble graph and filters the
  teams (#387). `tests/e2e/modules.spec.ts` (#392) draws every built-in module on the real 2026
  event, with data and with none (No Data), and compares each with a screenshot in light and dark
  mode on a phone and a desktop; the screenshots are taken on Linux, where CI runs (README.md,
  "Screenshots"). The edit journey is built (#410): `tests/e2e/edit-page.spec.ts` flags,
  promotes and deletes records. The scanner journey is built (#411): `tests/e2e/scanner.spec.ts`
  scans a code from the camera (Chromium's fake camera playing a video of a real code) and from
  photos, sends it, undoes it, and keeps codes scanned with no connection. The setup journey is
  built (#413): v6 has no wizard to save a configuration (R-32), so `tests/e2e/settings.spec.ts`
  signs in, opens the settings page and sees each secret set, the database and TBA answering and
  each season's findings, and checks that a server with no database says so on every page.
  `tests/e2e/event-day.spec.ts` (#417, Phase 4's exit criterion) plays the journeys together on
  an event an admin creates from the admin page: three phones scout a match from TBA's schedule,
  one with no connection; the admin scans a picture of that phone's QR code, flags one record and
  deletes another; and the public analysis page shows the two records left. The phone, back
  online, sends its record too, and it is not stored twice. **[added 2026-12-02, #445]**
  `tests/e2e/usage-guide.spec.ts` plays a scouter, an admin and a reader of the data once more,
  on a server of its own, and compares each step with the Usage Guide's picture of it
  (`docs/usage-guide/images/`, README.md, "Screenshots"); `tests/unit/usage-guide.test.ts`
  checks that every name the guide puts in bold is SPOT's own text.
- **T-8** Offline behavior is tested by loading the app, going offline in the browser
  harness, and asserting the scouting and analysis pages still function from cache. v6:
  `tests/e2e/offline.spec.ts` (#361) does so for the scouting client, reading its QR code back
  with a decoder, and for the analysis page, which opens an event viewed online (#390).
- **T-9** Test fixtures must not require live TBA or FMS credentials; all external calls are
  recorded or stubbed. A small recorded TBA event (matches, teams, coprs) is checked in. v6: the
  unit tests pass a stub `fetch`; the browser tests' server (`tests/e2e/server.ts`, #363) answers
  TBA from the recorded events' matches, COPRs and teams (#382), through `TBA_API_URL`, so nothing
  reaches TBA.
- **T-10** Executables (document 05) are testable in isolation: each `execute`/`reverse`
  pair is exercised against a fake button/layer DOM, and `reverse` after `execute` must
  restore the prior state (this would have caught F-1). v6: no executable has a `reverse`. A
  built-in records on the press what it changed, and undo puts that back (document 05 SC-24).
  An extension's changes are found by comparing before and after (SC-38, #362).
  `tests/unit/scouting-session.test.ts` and `tests/unit/executables.test.ts` play a press and its
  undo through the session and check the state is restored.

Mapping of the manual System Test Plan to automated layers:

| Manual test                                        | Automated by                                        |
| -------------------------------------------------- | --------------------------------------------------- |
| Data visualization per team vs TBA                 | T-4 golden dataset; T-7 smoke render of each module |
| Auto Pick List order                               | T-2 (if restored)                                   |
| Choose event                                       | T-5 event-scoped endpoints; T-7                     |
| Bubble graph axes                                  | T-7                                                 |
| Simulate Match prediction                          | T-2 probability math (if restored)                  |
| Side stats sanity                                  | T-4                                                 |
| Offline analysis                                   | T-8                                                 |
| Demo connection and non-persistence                | T-5, T-6                                            |
| Generate event key; schedule matches TBA           | T-5 setup API; T-2 schedule normalization           |
| Delete TMPs from `/edit`                           | T-5, T-7                                            |
| QR scanning and submit                             | T-2 round-trip; T-5 submission de-dup; T-7          |
| CSV export                                         | T-2 columns; T-5 endpoint                           |
| Sign in appears on `/admin`                        | T-6                                                 |
| Go to Analysis                                     | T-7                                                 |
| All buttons appear in readout; undo removes action | T-2 (undo/readout logic); T-10; T-7                 |
| Submit creates TMP                                 | T-5, T-7                                            |
| No two scouters on one robot                       | T-2/T-6 assignment                                  |
| Manual schedule                                    | T-5, T-7                                            |
| Offline scouting and QR generation                 | T-7, T-8                                            |
| Offline admin scan and later sync                  | T-5 sync endpoint; T-8                              |

## System test plan (from the SPOT System Test Plan, mapped to features)

Analysis

- Data visualization per team makes sense versus TBA for several teams.
- (If restored) Auto Pick List ordering roughly matches qualification rankings.
- Choose Event: pick another official event; attending teams and data match TBA.
- Bubble graph: data visible; all axis options selectable; values plausible.
- (If restored) Simulate Match: predictions roughly match actual results.
- Side stats: no absurd cycle times or percentages.
- Offline analysis: clear site data, load the page online and view two events, disconnect,
  reload — all features work for both events (OF-3); an event not viewed while online shows
  the offline notice.

Demo

- Connection shows "Connected"; scouting flow behaves as in match scouting with immediate
  entry; data does not change the database (verify in `/analysis` and `/edit`).

Setup

- Generate event key: appears in the event dropdown; robots match TBA; `/admin` schedule
  matches TBA.
- Demo toggle: data is not registered when on.

Admin

- Delete TMPs from `/edit`; reload; gone.
- QR code scanning: choose camera, scan, submit; data appears for that team in `/analysis`
  and `/edit`.
- Export Data downloads a CSV listing all teams for the event.
- Restart server works with the access code.

Match scouting

- Sign in; name appears on `/admin`.
- Settings → Go to Analysis opens the analysis page.
- Connection status shows connected without errors.
- Every action button appears in the last-actions readout; `/analysis` reflects new data;
  undo removes the action from both the readout and the resulting data.
- Submitting a match creates a TMP visible in `/edit`; analysis updates.

Team assignment

- Two scouters are never assigned the same robot (admin panel and device screens agree).

Manual schedule

- Create a manual schedule in `/schedule`; scout matches from it.

Offline scouting

- Clear site data; load the page several times online; disconnect; reload; scout a match;
  a QR code is generated on submit.

Offline admin

- Clear site data; load `/admin` several times online; disconnect; reload; scan a QR code
  (data is cached and synced later).

Other

- Documentation updated; code reviewed for efficiency, no hard-coding, structure, conventions.
