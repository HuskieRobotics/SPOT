# 05 — Scouting Client (route `/`)

The scouting client is the app scouters use on phones/tablets. It is one HTML document with
four pages (`landing`, `form`, `waiting`, `match-scouting`) plus a persistent status bar.

## Global chrome (all pages)

- **SC-1** Status bar (top): a reload icon (opens a "Warning — Are you sure you want to
  reload?" modal with a Reload action), a socket status text `Not Connected` / `Connected`
  (class `connected`) / `Disconnected` (class `disconnected`), a `scouting-info` label shown
  once assigned (`Match: N | Team: T`, colored `--error` red if the robot is on the red
  alliance of that match, else `--accent` blue), and a `last-actions` readout.
- **SC-2** Last-actions readout: the last three _distinct-run_ action ids in the queue,
  oldest→newest, each with `(n)` if repeated consecutively, joined by `➔`. Includes temp
  actions.
- **SC-3** Settings overlay (menu icon on landing; `settingsmenu.js` on all pages): buttons
  "Enable/Disable Dark Mode" (toggles `localStorage.theme` and `data-theme`), "Go To Analysis"
  (opens `/analysis` in a new tab), "Go To Admin" (opens `/admin`). Clicking outside closes it.
- **SC-4** Feedback overlay: "We appreciate your feedback!" with "Create GitHub Issue"
  (opens `https://github.com/HuskieRobotics/SPOT/issues`) and "Email Feedback" (opens a Gmail
  compose to `spot@team3061.org`).
- **SC-5** PWA: registers `/sw.js`; shows install prompt modal once (`beforeinstallprompt`).
- **SC-6** Configs are fetched at load: `/config/config.json`, `/config/match-scouting.json`,
  `/config/qr.json`.

## Landing page

- **SC-7** Shows logo, "SPOT" title, a `DEMO` label (visible only when `/auth/isDemo` returns
  true), a version string (`2026 v5.2.0`), and buttons: "Sign in with Google", "Sign in
  Manually", "Give Feedback".
- **SC-8** Google sign-in: loads `apis.google.com/js/platform.js`, initializes `gapi.auth2`
  with a hard-coded client id, verifies the id token against `GET /auth/verify` (header
  `token`), and on success switches to `waiting`. The Google button is deactivated after
  5 s or on init failure. **This feature is documented as non-functional**; a rewrite may drop
  it or implement it properly (server verifies with `process.env.CLIENT_ID`).
- **SC-9** "Sign in Manually" → prefill form from localStorage and switch to `form`.

## Sign-in form

- **SC-10** Fields: First Name, Last Name (required); Match Number and Robot # are shown
  **only** when the client is in offline mode or currently disconnected.
- **SC-11** Save: persist first/last name to localStorage; `scouterId = firstName + lastName`
  (no separator).
  - Online: send `updateState({ scouterId, status: WAITING })` and switch to `waiting`.
  - Offline: set `matchNumber`, `robotNumber`, `scouterId`, `status: WAITING` locally and go
    straight to `match-scouting`, showing the scouting-info label.

## Waiting page

- **SC-12** Title "Waiting to be assigned...", a spinning gear image, and a rotating hint
  (shuffled list, cross-fades every ~7 s):
  - "If you misclick a button, you can always press UNDO to undo your mistake!"
  - "Show up to scout on time! Try to be there a few minutes in advance."
  - "Stay focused when scouting. Data you collect helps your team greatly."
  - "If you ever have an issue, make sure to notify the scouting team."
  - "Before you leave, let the scouting team know so they can replace you."
- **SC-13** Leaving the waiting page is driven by the server `enterMatch` event (document 06):
  after 100 ms, if the (robot, match) assignment differs from the last one entered and the
  status is not NEW, switch to `match-scouting`, show the scouting-info label, and show a
  modal "Match Information — You have been assigned team T in match N." with an OK button.

## Match-scouting page — grid construction

- **SC-14** The grid is a CSS grid with `gridColumns` × `gridRows` from config. Each button in
  every layer becomes a `div.grid-button` with the configured classes, label, and
  `grid-area`. Buttons from all layers exist in the DOM; visibility is toggled per layer.
- **SC-15** Each button object remembers `configId` (original id), `originalDisplayText`,
  `originalClass`, `originalGridArea`, and its DOM element.
- **SC-16** Press feedback: `pointerdown` adds `.pressed`; `pointerup/leave/cancel` removes it
  after 90 ms.
- **SC-17** Initial state: layer 0 shown; timer not running; match-control buttons read
  "Start Match".
- **SC-18** Variables from `matchScoutingConfig.variables` are initialized as
  `{ current: value, previous: [] }`.

## Button types

| type            | Press behavior                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`        | Push `{ id: prefix + button.id, baseId: button.id, ts: time }`; run executables; update readout; if the button is an A-Stop button and `time > 140000`, engage the A-Stop lock. |
| `undo`          | See SC-24. Then run the undo button's own executables.                                                                                                                          |
| `none`          | Push a **temp** action `{ id: button.id, baseId, ts, temp: true }` (never submitted); handle shift toggles (SC-22); run executables.                                            |
| `match-control` | Start the match (SC-19) or, when `time <= 0`, submit (SC-27).                                                                                                                   |
| `label`         | Non-interactive text cell.                                                                                                                                                      |

## Timer, phases, and action-id prefixes

- **SC-19** Start: pressing a match-control button while the timer is stopped pushes a temp
  `startGame` action, sends `status: SCOUTING`, records `start = Date.now()`, sets
  `displayText` from the largest transition, runs the button's executables (the default
  config uses `layer [0,1]` to leave the pre-match layer), and starts a 10 ms interval.
- **SC-20** Each tick: `time = totalTime - (Date.now() - start)`; while
  `time <= nextTransitionKey`, apply that transition (set `displayText`, push previous variable
  values and set new ones, `showLayer(layer, conditional, always)`), then drop it. When
  `time <= 0`: every match-control button (all layers) shows "Match Complete" for 2 s then
  "Submit Match", and the interval stops.
- **SC-21** Match-control label while running: `"<seconds with 2 decimals> | <displayTextWithShift>"`.
- **SC-21a** **[A-16]** Real 2026 timing: 160 s total = 20 s auto + 140 s teleop; teleop =
  10 s transition + four 25 s shifts + 30 s endgame. The config's `159999`/`140000`/`130000`
  transitions encode exactly this with no extra time. **BL-298** The field timer also pauses
  for roughly 3 s between auto and teleop; the scouting clock must be able to hold for a
  configurable duration at that transition. **BL-230** A guarded 2× clock control is needed
  for re-scouting from video.
- **SC-22** Shifts (2026 game logic, hard-coded constants): `teleopTime` = smallest transition
  time whose `displayText` contains "teleop" (case-insensitive), default 130000;
  `endgameTime = 30000`; `shiftSwitchInterval = 25000`; `autoPhaseEndTime = 140000`.
  Pressing `teleopActive` / `teleopInactive` (type `none`) sets the current shift to
  active/inactive, increments that shift's counter, records the switch time, and marks
  `shiftButtonPressed`. Thereafter every 25 s of match time the shift toggles and the counter
  for the new shift increments. Display/prefix rules:
  - `time > teleopTime` → `displayText` (e.g. "Auto", "Teleop Transition").
  - `teleopTime > time > endgameTime` → `"Active Shift N"` / `"Inactive Shift N"` if a shift
    button was pressed, else `displayText`.
  - `time <= endgameTime` → `"Endgame"`.

  **v6 (decided 2026-11-20, #326):** the shift constants are configuration (a repeating `shift`
  segment with two kinds, docs/spec/20 CS-4), and `alternate: true` makes the selected kind move
  to the other one at each shift boundary of the **field clock**, not 25 s after the press. A late
  press made every later v5 flip late: of 625 shift presses whose label disagrees with the rest of
  their 25 s slot, 420 fall in the slot's first 5 s (2026mnwi). A later press of either toggle
  selects that kind from then on. Which alliance's hub is active first could come from TBA after
  the match, but v6 does not use it (decided 2026-11-20). v6 also drops the per-kind counter: an
  action records the clock's slot (1-4) as its `segmentIndex`, so `active3` is the third 25 s
  slot, not the third active shift (docs/spec/21 DV-1).

- **SC-23** Recorded action id = `camelCase(displayTextWithShift)` (non-alphanumeric runs
  removed, following char upper-cased, first char lower-cased) + `button.id`. Examples:
  `auto` + `StartShooting` → `autoStartShooting`; `teleopTransition` + `AZone`;
  `activeShift1` + `RatingPassing3`; `endgame` + `Fall`; `auto` + `aStop` → `autoaStop`.
  Before the match starts the prefix is empty (e.g. `preloadFuel`).

## Undo semantics

- **SC-24** Undo is allowed only when `actionQueue.length > variables.minOfQueueLength`.
  When allowed:
  1. Pop the last action; resolve its button by `baseId`.
  2. If that button is `match-control` (undoing "Start Match"): reset `time = totalTime`,
     clear the A-Stop lock, send `status: WAITING`, clear the interval, relabel "Start Match",
     `timerActive = false`, `showLayer(0)`.
  3. If it was an A-Stop button: clear the A-Stop lock.
  4. If currently in teleop (`time < teleopTime`) and both the auto layer (from the transition
     whose text contains "auto") and the teleop layer (target of `teleopActive`'s `layer`
     executable) are known, replace any snapshot in the layer history that equals the auto
     layer with the teleop layer; if the oldest snapshot equals the teleop layer, show it.
  5. Call `reverse` on each executable of the undone button, in order.
     Regardless of whether anything was undone, run the undo button's executables and update
     the readout and A-Stop state.
- **SC-25** Layer history (`previousLayers`) is a stack of rendered button sets pushed by
  `showLayer`, `layer`, and `conditionalLayer`; `layer.reverse` pops and re-shows the new top;
  `conditionalLayer.reverse` pops twice (if possible) and re-shows the top.

## Layer rendering

- **SC-26** `showLayer(index, conditional = {}, always = [])`: hide every button; if
  `conditional` is non-empty, show a button in the target layer only if it is listed in
  `always` or if, for some variable, the button is listed under a value equal to that
  variable's current value; otherwise show all buttons in the layer. Push the rendered set.
  An out-of-range index falls back to layer 0 with a console warning.

**[A-17]** These are real 2026 rules; the maintainer considers the shift model to be
configured through `match-scouting.json`, but the 25 s interval, endgame boundary, and
`teleopActive`/`teleopInactive` ids are constants in code today. The rewrite must move them
into configuration.

## A-Stop lock

- **SC-27a** A button is an A-Stop button if any of its label/id strings, lower-cased with
  spaces and hyphens removed, contains `astop`.
- **SC-27b** Pressing it while `time > 140000` sets the lock. While locked (`time > 140000`),
  every button except `undo` and `match-control` types gets `.disabled` (pointer-events none,
  60% opacity), the page root gets `.a-stop-active`, and a centered banner reads: "You pressed
  the A-Stop button, all the buttons will be disabled until Auto ends. If this is a mistake
  then press the Undo button". The lock releases automatically once `time <= 140000`, or on
  undo of the A-Stop action, or on match restart. **[A-18]** The intent is "until the end of
  auto"; derive the boundary from the auto→teleop transition in config instead of a constant.

## Alliance zone buttons

- **SC-28** For each layer containing buttons with `configId` `AZone` and `OAZone`:
  - If `SWAP_ZONE_BUTTON_LOCATIONS` is true, swap their grid areas.
  - If the scouted robot is on the **blue** alliance of the current match (from
    `/admin/api/matches`), swap their ids and display texts (so the physical left/right
    position maps to the red/blue end of the field, while the recorded id stays relative to
    the scouted robot's own alliance).
    Re-applied whenever scouting state updates (`spot:scouting-state-updated` event).
    **[A-19]** Purpose: the team's seating side changes between events and even between days,
    so the blue alliance may be on the left or the right. The admin sets the field orientation
    once so that what scouters see in SPOT matches what they see on the field; the setting
    should therefore be a single "field orientation" that drives zone-button placement, the
    position-capture map rotation, and (module option) the heatmap.

## Executables (client behaviors)

- **SC-29 `layer [from, to]`**: hide all, show layer `to`, push snapshot. Reverse: pop, show top.
- **SC-30 `conditionalLayer [from, to, always, conditional]`**: like `showLayer` with
  conditional filtering. Reverse: pop (twice if >1), show top.
- **SC-31 `setVariable [name, value]`**: create or update `variables[name]`, pushing the old
  value to `previous`. Reverse: pop `previous` into `current`.
- **SC-31a** **[A-21, BL-60]** Position lock explained: after a scouter taps the field map, any
  further position-requiring button pressed within the lock window (1 s today) reuses that
  position instead of showing the map again, on the assumption the robot has not moved. The
  window must be configurable.
- **SC-32 `position []`**: if within 1000 ms of the last captured position (position lock),
  attach the locked position to the last action, flash all position-capable buttons' borders
  `#00ffa5` (0.5vw) for the lock duration, and refresh the lock. Otherwise overlay a
  full-screen white container with `/img/field.svg` (`object-fit: contain`, black background,
  rotated 180° when `SWAP_ZONE_BUTTON_LOCATIONS` is true). On click: compute x,y as integer
  percentages of the rendered image (clamped 0–100, inverted when rotated), store into the
  last action's `other.pos`, show a 500 ms blue "click indicator" dot at the click point,
  start the position lock (border flash), and remove the overlay. Reverse: no-op.
- **SC-33 `constantPosition [pos]`**: set last action's `other.pos = pos`.
- **SC-34 `climbHighlight`**: remove `.highlight` from every button that has a `climbHighlight`
  executable, add it to this button. Reverse: remove from this button; re-highlight the
  button of the most recent remaining action whose id is a highlightable button id.
  (**NOTE**: matches on the _prefixed_ action id versus un-prefixed button id, so the reverse
  lookup only works when the prefix is empty; see document 12.)
- **SC-35 `clearHighlight`**: remember whether highlighted, remove it. Reverse: restore.
- **SC-36 `hide`**: `display:none`. Reverse: `display:flex`.
- **SC-37 `multiplier [n]`**: push `n-1` copies of `{ id: button.id, ts }` (un-prefixed id).
  Reverse: pop `n-1`. Warns if used on non-action buttons.
- **SC-38** Executables run in array order; an exception is logged and rethrown as
  `Error occured within <type> executable!`.

## Submission

- **SC-39** When the timer has expired, pressing a match-control button: disable all buttons,
  show notice "Submitting Data...", build the TMP (filter out temp actions, clamp `ts >= 0`,
  generate `matchId_rand`, set `timestamp`, `clientVersion = config.VERSION`, `scouterId`,
  `robotNumber` (Number), `matchNumber` (Number), `eventNumber = config.EVENT_NUMBER`,
  `flagged: false`), store it in IndexedDB, then `ScoutingSync.sync()`.
- **SC-40** If sync succeeds: send `status: COMPLETE` and reload the page (returning to
  landing).
- **SC-41** If sync fails or offline: render the QR code (document 03 format) full-screen with
  a "Tap to Dismiss" button; tapping removes it and reloads the page. The TMP remains in
  IndexedDB and will be offered on the next successful connection.
- **SC-42** Sync popups: "Syncing Data..." (notice, 5 s), "Data Sync Complete!" (success, 2 s),
  "failed to sync data!" (error, on 5 s timeout).

## Connection handling (client side of document 06)

- **SC-43** On connect: `offlineMode = false`, `connected = true`, emit full state, update the
  status label, run `sync()`. A 1 s fallback checks `socket.connected` and runs the connect
  handler if the event was missed; otherwise shows "failed to connect!".
- **SC-44** On disconnect: `connected = false`, label "Disconnected".
- **SC-45** On `adminDisconnect`: switch to landing, status `DISCONNECTED_BY_ADMIN`.
- **SC-46** On incoming `updateState`: merge into local state, dispatch
  `spot:scouting-state-updated`, refresh the scouting-info label.
- **SC-47** On `syncRequest`: run `sync()`.
- **SC-48** `updateState` (outgoing) resolves only after the server acknowledges.

## v6: signing in (#356)

v6 replaces SC-9 to SC-11 (a typed first and last name) with sign-in by student ID from a roster,
document 12 SEC-6 to SEC-8a: the join code once per device, then a name from the roster or
**I'm not on the list**. It works offline from the roster the device last read (OF-1). The
screen is `src/components/scouter/sign-in-screen.tsx`, on the scouting client's landing page
(#359); `/sign-in` redirects there. Asking for the match and team when offline (SC-10) is in
"v6: offline" below (#361).

## v6: the scouting rules (`src/scouting/`, #322)

v6 implements the rules above for a v2 configuration (document 20) as a pure state machine:
`src/scouting/session.ts` holds the state and what each press does, `clock.ts` the match clock,
and `view.ts` what the screen shows. The scouting-screen preview and the scouting client (#359)
drive the same code. `tests/unit/scouting-session.test.ts` is named after the requirements here, and
plays whole random matches of the 2022, 2023, 2025 and 2026 configurations to check that what
they record agrees with the clock, the configuration and the data model. Where v6 differs from
the v5 behavior above (decided 2026-11-21, #322):

- **SC-2** The readout shows the id each press records, so an alliance-relative button on blue
  shows its partner.
- **SC-17, SC-19** The first screen is `layout.initialLayer`, and the match control shows its own
  label until the start.
- **SC-20, BL-298** Phase times are configuration, not v5's constants, and the clock is computed
  from real time (NF-3). A phase with `pauseMs` holds the clock at its start for that long. When
  a phase begins it sets its `variables` and, if it has a `layer`, shows that layer as a fresh
  screen, filtered by its `always` and `conditional` (SC-26). A segment with a `layer` does the
  same.
- **SC-21** While running, the match control reads "<seconds> | <period>". The period is the
  phase label, the segment label, or the kind, segment and slot ("Active Shift 2"), and
  "(paused)" is added during a hold.
- **SC-23** A press records the button id and its period (CS-16, DV-1), with `ts` never below 0.
  A press before the match has no period and `ts` equal to `timing.totalMs`.
- **SC-24, SC-25: undo.**
  - The queue holds one entry per press, temp presses included. A multiplier's copies belong to
    one press.
  - Undo is allowed while the queue holds more entries than `rules.undo.minQueueLength`.
  - Undo removes the last press with all its actions, closes every screen that press opened,
    and puts back what its executables changed: variables, hidden buttons, highlights, a selected
    kind and a lock.
  - A screen the clock opened since the press stays, so undoing an auto press in teleop leaves
    the teleop screen. This replaces step 4, which patched the layer history for the auto and
    teleop layers only.
  - Undoing the start returns to before the match.
- **SC-27** Button locks are `rules.buttonLocks` (named `locks` until 2026-12-09, #476). A
  trigger press engages its lock unless the lock's `untilPhase` has begun. The lock releases when
  that phase begins, when the trigger press is undone, or when the start is undone.
- **SC-28** The scouted robot's alliance and the field orientation are settings of the session.
  - On blue, the button in each alliance-relative pair's place records its partner and shows
    the partner's label.
  - A flipped field swaps the pair's places and turns the field map. A tap on a turned map is
    stored turned back, so a position always reads the same way.
- **SC-32, SC-31a** While the map waits for a tap, no button can be pressed. The position lock
  (`rules.positionLockMs`, or the executable's own `lockMs`) runs in real time.
- **SC-32 (decided 2026-11-29, #432)** A position is the tap's place on the drawn picture, in
  whole percentages from 0 to 100. A tap beside the picture, in the band `object-fit: contain`
  leaves, is ignored, and the map keeps waiting. v5 clamped it onto the picture's edge (F-30).
- **SC-34, SC-35** An `exclusiveHighlight` (v5's `climbHighlight`) belongs to the button id, so
  it shows on every layer with that button: 2026's Start Shooting stays lit from auto into
  teleop. Undo puts back the highlights from before the press, which fixes F-1.
- **SC-37** `multiplier` records the action `count` times in one press.
- **SC-38** An extension executable (#362; `src/scouting/extensions/`,
  `docs/extension-executables.md`) may change what the scouter sees, never what the session
  records.
  - It is given frozen copies of the variables, highlights and hidden buttons, of the press and
    the presses before it, and of the configuration and settings. It returns the variables,
    highlights and hidden buttons, and the session keeps only those three.
  - Undo puts back what it changed, found by comparing before and after, so an extension has no
    reverse to write (T-10). v5's hand-written reverses caused F-1.
  - A throw, or a result that is not a view, is logged and the press records without the
    executable. v5 rethrew, which lost the press mid-match.
  - It records nothing, so the QR code needs nothing for it (document 03 DM-15e).
  - It is built into the app's bundle, so the service worker keeps it with the rest of the app
    and it works offline (OF-5).
  - The session does nothing for a type it does not have. config:check reports one as an error,
    and the server refuses such a file (document 20 CS-17).
- After the clock reaches 0, presses still record with `ts` 0. The match control shows "Match
  Complete" for 2 s, then "Submit Match".

## v6: the scouting screen and its preview (`/scouting-preview`, #322, gate K-5)

The screen is built from React components in `src/components/scouting/` that drive the rules
above; the preview wraps them in controls, and the scouting client wraps them in sessions and
sync (#359). `useScoutingSession` holds the state and ticks the clock on each animation frame while the
screen changes with time. `ScoutingScreen` is the status line, the grid, a lock's message and the
field map. `ScoutingGrid`, `FieldMap` and `RecordedActions` are its parts.

- **SC-6** The configuration is read by the server, not fetched as static files (document 20
  CS-17).
- **SC-14** The grid has `layout.rows` × `layout.columns` cells, and `gridArea` counts the lines
  between them, as CSS does. A `gridArea` past the grid adds rows or columns at the edge, as it
  did in v5; config:check warns about it. Text size follows the screen's width, and a label's
  line breaks (`\n`) are kept. **[added 2026-12-02, #444]** A button's label is its
  `textColor`, or else black or white, whichever is easier to read on the button; a highlighted
  button's label is always SPOT's choice (NF-9).
- **SC-16** Press feedback starts on `pointerdown` and ends 90 ms after the finger lifts. A
  button's `touch-action: manipulation` keeps a quick double tap from zooming the page, as iOS
  otherwise does. Tested with a finger's touch events on Chromium and WebKit (#443).
- **SC-1, SC-2** The status line shows the last-actions readout on the right. The preview shows
  the layer on screen on the left, where the scouting client shows the match and team. It is 7%
  of the screen's height, and at least 40 px (#471).
- **SC-27b** A locked button is disabled and drawn at 60% opacity. The lock's message is shown
  over the middle of the screen and does not block the buttons under it.
- **SC-32** While the position lock runs, every button with a `position` executable on the screen
  has a `#00ffa5` ring. The map is drawn whole (`object-fit: contain`); a tap is measured in
  percent of the drawn image, not of its box, and a flipped field turns the map 180°.
- **SC-34** A highlighted button is drawn in v5's `#2f5f77` with a light ring, over any color.

**The preview** (decided 2026-11-22). `/scouting-preview` draws the active configuration;
`?season=2025` draws a folder under `config/seasons/`, and a page lists them all. It reads
`match-scouting.json` on every load, so a student saves the file and reloads. While the file has
errors (config:check's, K-2) the page lists them instead of the screen; warnings are listed above
it, collapsed. The other three files are not checked here. Controls: alliance and field
orientation (SC-28), speed (1×, 2×, 5×, 10×), skip to the next phase, segment or shift, a new
match, a phone (19.5:9) or tablet (4:3) screen, and **Show grid**, which numbers every cell by
row and column and shows each button's id and `gridArea`. Beside the screen, the actions recorded
so far are listed newest first in the data model's shape (document 21 DV-1), and submitting says
how many a real match would send. `tests/e2e/scouting-preview.spec.ts` plays a 2025 match to
submission and drives 2026's A-Stop lock, field map, alliance zones and shift kinds, on the phone
viewport first.

## v6: the scouting client (`/`, #359)

The client wraps the scouting screen in sign-in, sessions and the device's storage. Its rules are
plain TypeScript in `src/scouter/` (`match.ts`, `connection.ts`, `device.ts`), tested in
`tests/unit/scouting-client.test.ts`; the pages are in `src/components/scouter/`, and
`tests/e2e/scouting-client.spec.ts` plays the whole journey on a phone held in landscape (T-7).
Decided 2026-11-24:

- **SC-7, SC-8** The landing page shows the logo, "SPOT", the version (from `package.json`), the
  sign-in screen, and links to feedback and the scouting-screen preview. Google sign-in is gone
  (F-13). On a demo, the sign-in screen shows the demo's join code, with a button that fills
  it in, and the waiting screen says what happens at a real event (#374, document 01).
- **SC-1, OF-7** One status line on every signed-in page: the menu, the connection (**Connected**;
  **Disconnected** once connected since the page loaded; **Not connected** before that), and the
  match as the field names it (`Qual 12 | Team 3061`, DV-17) on the alliance's color with black
  text. A finished scouter waits with no match shown. The reload icon is the menu's **Reload**:
  every press is saved, so a reload loses nothing and needs no warning.
- **Connection (RT-5 to RT-8, F-17)** The stream is read with `fetch`, so a refusal's reason is
  readable. Attempts back off from 1 s to 10 s with no message per attempt; the browser coming
  back online tries at once; a stream silent for 45 s (two missed heartbeats) is reopened. If
  the registry no longer knows the scouter (a sign-in made offline, an entry removed while the
  device was away), the device signs in again on its own. It signs out only when another device
  took the session, the join code is wrong, or the registry sends `signed-out`.
- **SC-12** The waiting page shows a turning gear, v5's five hints shuffled and changing every
  7 s, and who is signed in. Once assigned, it shows the match and robot to wait for.
- **SC-13, RT-27** A new robot shows "You have been assigned team T in Qual N." until the
  scouter presses OK, on any page. The OK is kept on the device, so a reload or a lost request
  never asks again; the device sends it when the connection returns.
- **RT-6** The match screen opens when the registry sends the scouter in (`enter-match`, or a
  `state` that says so), never again for a match finished on this device. Before Start Match,
  a new robot replaces the screen; once started, nothing replaces it until it is submitted.
- **BL-54** A robot taken back before the scouter started (the match changed, or an admin
  released it) closes the match screen with a message saying why, on any page; the next robot
  follows. After the start, a release ends the match with what it recorded kept; a match change
  never interrupts it.
- **RT-26, F-23** The device keeps who is signed in, what the registry last said, the field
  orientation and event, the configuration, and the match in progress with the configuration it
  began with, saved after every press. A reload resumes the same presses, screens, highlights and
  clock: the clock is read from real time (NF-3), so it stands where it would have, from the first
  frame after the reload (#443; before, it showed the saved time until its first tick).
- **RT-27, RT-28** Whatever the registry missed while the connection was down (an OK, a start, a
  finish) is sent again the next time it says where the scouter is.
- **SC-39** Submit keeps the match on the device as a finished record (its actions, match, team,
  alliance, event, nonce, scouter, app version and time), tells the registry `finish` and
  `ready`, and sends it (#360). A match that ended early (released, signed out) is sent as
  `partial` (RT-34).
- **SC-40, SC-42** Sent at once: the status line says **Sending…**, then **Match sent.** The v5
  page reload after a sync is gone: the client returns to the waiting page by itself.
- **SC-41** Not sent (no connection, a wrong join code, a record the server refused): the QR code
  fills the screen, black on white in either theme, with the match, the reason and **Tap to
  dismiss**, and the match stays on the device. The code is drawn with the configuration the
  match was scouted with, kept beside the record for as long as a record needs it.
- **OF-2, BL-93, RT-21, RT-28** The device keeps every finished match in IndexedDB until the
  server acknowledges it (`src/scouter/records.ts`), and sends them (`src/scouter/sync.ts`) on
  start, after each submission, when the connection or the browser comes back, every minute
  while any are left, and on **Send now**. The waiting and landing pages list them, each with its
  time, the server's reason if it refused it, and its QR code; the status line shows **N not
  sent** on every page. The handoff is safe against a reload: Submit writes the record to
  `localStorage` in the same moment it leaves the screen, and the app moves it to IndexedDB, at
  once or on the next start. A browser that refuses IndexedDB keeps them in memory and says a
  reload would lose them. Reset app data clears them, after warning how many.
- **SC-28** The robot's alliance comes from the schedule at the moment the scouter is sent in,
  and the field orientation from the admin setting, live.
- **BL-230** The menu offers **2× speed, for a video…** during a match, behind a confirmation;
  the status line shows **2×** while it runs, and **Back to normal speed** ends it. Recorded
  times stay in match time.
- **SC-3, SC-4, OF-8** The menu: dark or light mode (kept on the device and applied before the
  first paint), Analysis and Admin in a new tab, Give feedback (the GitHub issues page; v5's
  email link is gone), Reload, Change join code, Sign out (asking first during a started match,
  whose record is kept), and Reset app data, which says how many matches not yet sent would be
  lost. **[added 2026-12-02, #471]** The menu button is at least 44 px wide and 40 px tall (NF-1,
  below).
- **SC-6, CS-17** The configuration comes from `/api/config/match-scouting` and is kept on the
  device for a reload without a connection.
- **NF-1** Landscape fills the screen on phones and tablets; held upright, the scouting screen
  asks to turn the phone (BL-43, below). On a phone (#451, decided 2026-12-01):
  - The match screen, the QR code, dialogs, the menu and every page keep clear of the phone's
    camera cut-out, rounded corners and home bar. `viewportFit: "cover"` lets the background fill
    the screen, and `src/app/globals.css` reads how far each reaches
    (`env(safe-area-inset-*)`): the body's padding, `min-h-safe`, and `p-safe-*`, `top-safe-*`
    and the like for what is fixed to the screen.
  - On a touch screen, a text box is at least 16px. iOS zooms in on a smaller one when it is
    focused and stays zoomed in, so the match screen that follows ran off the edge.
  - The menu button is at least 44 px wide and 40 px tall, as Apple asks of a touch target, and
    the status line it sits in is at least 40 px tall (#471). At 28 px, at the top edge of an
    iPhone held sideways, it took many tries to open. Held sideways, the taller status line takes
    about 4% of the grid's height.
  - In a browser tab on a touch screen, the match page is a little taller than the screen, so a
    swipe up hides the browser's bars: Safari hides them only when a page scrolls. The match
    screen is fixed, so it fits whether they show or not. Installed, SPOT has no bars, and the
    page doesn't scroll.
- **BL-43** (#442, decided 2026-12-01) Held upright, the match page covers the scouting screen
  with **Turn your phone sideways**, the match and team, and how to undo a rotation lock (on an
  iPhone, Portrait Orientation Lock in Control Center; on Android, Auto-rotate).
  - A prompt only, never a portrait layout: a web page can lock the orientation only in
    fullscreen on Android, and never on an iPhone, and the grid and the field map are laid out
    for landscape. No setting turns it off.
  - The scouting screen stays beneath it, only hidden, so its clock keeps running and turning
    back shows it as it was. Dialogs, such as an assignment, still show upright.
  - The pages before and after a match (landing, each step of signing in, waiting, and the
    matches not sent) and the analysis pages work upright, with no sideways scrolling (#4, #44).
  - Tests: `tests/e2e/scouting-client.spec.ts` starts a match upright, turns the phone back and
    forth mid-match, and submits with nothing lost; it and `sign-in.spec.ts` and
    `analysis.spec.ts` find no sideways scrolling upright.

## v6: offline (#361, document 18)

Decided 2026-11-25. The tests are `tests/unit/offline.test.ts` and `tests/e2e/offline.spec.ts`
(T-8).

- **SC-5, OF-5** A service worker keeps the app: `/sw.js` is
  `src/offline/service-worker.ts`, sent with the list of the build's files
  (`src/offline/shell.ts`). That list is every file under `.next/static/`, every image in
  `public/`, the web app manifest and `/`. It is read from the build output when the server
  starts answering, so `next build && next start` needs no extra step. A new build is a new
  worker, installed on the next online load; it deletes the earlier build's cache.
  - `/` comes from the network when it answers within 4 s, and from the cache otherwise (OF-7),
    whatever its query string.
  - Built files and images come from the cache.
  - Everything else goes to the network: the API, the event stream and other pages.
  - Only a production build registers the worker. Under `next dev`, `/sw.js` removes any worker
    a production run left, so code being edited is never served stale.
  - The legacy `public/icons/site.webmanifest` is replaced by `/manifest.webmanifest`
    (`src/app/manifest.ts`).
- **OF-5, OF-8** The scouting client keeps its own data in the device's storage, not in the
  worker's cache: the configuration (revalidated by `ETag` on every online load), the roster,
  the schedule and the settings. A configuration change therefore reaches a device on its next
  online load, and Reset app data clears the worker and its caches too, and the events the
  analysis dashboard kept (#390).
- **SC-5** On browsers that offer installation (Chrome and Edge), the landing or waiting page
  asks **Install SPOT?** once per device, never during a match. Safari users add it from the
  Share menu.
- **SC-10, SC-11, OF-1** With no connection, the waiting page shows **Scout without an
  assignment**, below the heading, without the gear and hint, so it fits a phone held sideways.
  It appears once the connection has tried and failed, so an online device never flashes it.
  - The scouter types the match (Qual or Playoff, and its number) and the team. A B team
    (`3061B`) is allowed.
  - A robot the registry gave the scouter before the connection dropped is filled in.
  - The alliance comes from that assignment, or from the schedule the device read with the
    roster (`GET /api/scouter/schedule`, kept as `spot.schedule`).
  - When the schedule does not have the team in that match, the form says so, and the scouter
    chooses the alliance by the robot's bumpers.
  - The match is scouted with the full configured grid, and submitting with no connection shows
    its QR code (SC-41).
- **A typed match and the registry.** The registry did not send the scouter into a typed match,
  so it hears nothing of it (no start, no finish) unless it gave the scouter the same robot.
  - It closes the match before Start Match only to send the scouter to another robot (BL-54).
  - A release or a match change for a robot the scouter did not hold leaves it alone.
  - Before Start Match, the menu's **Leave this match** closes it.
- **Signed in offline, on a second phone.** A scouter whose phone died signs in offline on
  another. On reconnecting, that phone takes the session over, because its sign-in is the newer
  one: the device remembers that the registry never heard of it. The first phone is signed out
  as usual. A phone whose sign-in reached the registry still signs out when another phone takes
  the session.
- **Event.** The device learns its event from the schedule route as well as the stream, so a
  scouter who never connected after signing in can still file a typed match, and draw its QR
  code, under the right event.

## Backlog items affecting this page (document 16)

BL-93 unsynced-matches list with per-entry retry and QR; BL-54 surface assignment changes to
scouters who have not started; BL-43 orientation handling; BL-7 accessible names; BL-35
optional end-of-match notes; BL-193 optional end-of-match tags.

## Developer affordances

- `devEnd()` (global) jumps the clock to the final millisecond for testing.
- `window.currentTime` mirrors the remaining time.
- A hidden "debug-switcher" page selector exists in the template (commented out).
