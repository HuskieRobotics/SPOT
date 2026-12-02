# 01 — Overview, Principles, and Glossary

## What SPOT is

SPOT (Scouting Platforms On Time) is an open-source, configuration-driven match-scouting
platform for FIRST Robotics Competition (FRC). A team hosts one SPOT server; scouters use
phones/tablets to record what a robot does during a match as a timestamped **action queue**;
the data is stored in MongoDB; a strategy team views per-team statistics, charts, and
comparisons on an analysis dashboard; and admins coordinate scouters live at the event.

- Author/owner: Team 3061 Huskie Robotics (contact `spot@team3061.org`).
- License: Apache 2.0.
- Version strings in the code base: landing page shows `2026 v5.2.0`; `package.json` says
  `1.0.0`; `config.json` `VERSION` is a team-chosen client data version (setup form sets `1.0`).
- Database schema generation: "SPOT v5" (incompatible with v4 and earlier; see document 10).

## Target users (personas)

The README defines four tiers a rewrite must continue to serve:

1. **New-to-scouting team** — deploys the preconfigured app with minimal setup; wants a
   working scouting UI and useful analysis out of the box for the current game.
2. **Configurer** — modifies JSON configuration (buttons, pipeline, modules) without code.
3. **Extender** — writes custom analysis transformers / modules / scouting executables as
   drop-in files without modifying core code.
4. **Forker** — treats SPOT as a documented, extensible code base to build a custom system.

Operational roles inside one team:

- **Scouter** — signs in by name on a device, waits for an assignment, scouts one robot per
  match, submits.
- **Admin / scouting lead** — selects the current match, assigns scouters, monitors
  connections, scans QR codes from offline devices, edits/flags/deletes data, exports CSV,
  restarts the server, edits config.
- **Strategy / drive team** — uses the analysis dashboard.

## Guiding principles (from README and CONTRIBUTING)

- **P1. Game-agnostic platform.** SPOT must work with any past or future FRC game by changing
  configuration only. Core code and transformer/module names avoid game terminology.
- **P2. No code required** to configure, set up, or use SPOT. **[A-1, A-5]** Confirmed as a hard
  requirement: students (and other teams) without programming experience must be able to
  customize the scouting interface and analysis pipeline through JSON (or an equally
  accessible format). The extension model is the feature that differentiates SPOT.
- **P3. Offline-capable for core features** (scouting and analysis) once the app has been
  loaded online at least once. This is a defining feature and a major source of complexity;
  document 18 states it as testable requirements OF-1 to OF-9.
- **P4. Extensibility by drop-in files**: transformers, analysis modules, and scouting
  executables are discovered from folders and compiled into client bundles at request time.
  **[A-5, A-49]** The mechanism may change, but runtime discovery of drop-in files is
  preferred; a tool that updates code on behalf of the user is acceptable.
- **P5. Works on all platforms** (iOS, Android, desktop web) as an installable PWA.

## High-level feature inventory

As v5 has it. What v6 does with each is in the "v6" paragraphs of documents 05 to 10, and its
pages are in document 11's [v6 routes](11-api-reference.md#v6-routes).

- Scouting UI: configurable button grid, layered screens, match timer with phase
  transitions, undo, position capture on a field map, per-button executables, A-Stop lock,
  alliance-aware zone buttons, last-actions readout, connection status, hints while waiting.
- Live coordination: Socket.IO-based scouter registry; admin selects the match; automatic
  robot assignment ensuring no two active scouters share a robot; auto-start when six
  scouters are waiting or when anyone is already scouting; admin force-start; admin
  disconnect of a scouter.
- Data capture: TeamMatchPerformance (TMP) documents; local IndexedDB buffering; sync with
  de-duplication; QR-code fallback (bit-packed binary) and a QR scanner page to ingest it.
- Schedule sources: The Blue Alliance (TBA) API, FRC Events (FMS) API for practice matches,
  or a manually entered schedule.
- Analysis: client-side pipeline of configurable transformers producing per-TMP and per-team
  derived values; enrichment with TBA score breakdowns (auto/endgame robot results) and TBA
  component OPRs; pluggable Plotly-based chart modules; team search; Compare Team Scores
  bubble graph; Filter Teams; CSV export; event switching; offline analysis via service
  worker cache.
- Data management: Edit page listing TMPs with filters, expandable action queues, flagging,
  deletion, and "NOT SCOUTED" placeholders per match derived from TBA.
- Setup: first-run wizard writes `config/config.json` after validating MongoDB and TBA key;
  event-code management; demo mode; zone-button swap; OPR key list; server restart.
- Deployment: local Node, Docker, Google Cloud Run script (config persisted in a GCS bucket);
  historical guides for Glitch, AWS AMI, Render.

## Demo mode (a product requirement, not a debug switch)

Demo mode lets a team evaluate SPOT with **zero installation effort**: open a hosted instance,
scout a pretend match alone, and look at the analysis. That is the whole reason it exists, and
it is why v6 keeps it. v5 implements it as `DEMO: true` in `config.json`; the behavior is
tabulated in document 06.

- **DM-MODE-1** v6 MUST keep demo mode, with the evaluation path above working end to end on a
  public instance: land, sign in, scout a match, submit, see the result in analysis.
- **DM-MODE-2** A single scouter MUST be able to scout alone. Demo mode enters the match
  immediately rather than waiting for a quorum or an admin (RT-13, RT-12a).
- **DM-MODE-3** Demo mode MUST be a property of a **deployment**, set from the environment at
  start-up, and MUST NOT be toggleable at runtime. In v5 it lives in the config file and
  disables admin authentication, so a runtime toggle on a production instance would switch off
  authentication for the real event (SEC-4, S-1).
- **DM-MODE-4** Demo data MUST be isolated from real scouting data and MUST be disposable: a
  demo instance carries its own tenant (DV-8) or its own event, and an admin can reset it. v5
  writes performances in demo mode and refuses deletes, so demo data accumulates with no way
  to clear it.
- **DM-MODE-5** Every page MUST show that it is a demo, as v5 does.
- **DM-MODE-6** Destructive and outward-facing actions stay refused in demo mode, and the
  refusal MUST say why rather than failing silently.

**v6 (#374, decided 2026-11-29).** `src/demo/`; tests `tests/unit/demo.test.ts` and
`tests/e2e/demo.spec.ts`.

- **Turning it on (DM-MODE-3):** `SPOT_DEMO=true` in the server's environment, read once as SPOT
  starts.
- **Its own database (DM-MODE-4):** a demo runs on a server and an empty database of its own. Demo
  mode refuses a database that holds any other event, so real data is never touched. Nothing a
  demo opens up is open until SPOT has found its database to be its own
  (`src/demo/database.ts`): `SPOT_DEMO=true` with `MONGODB_URI` still naming a team's database
  leaves the admin pages shut and the matches to an admin, as on any team's server, so students'
  names are never shown. The settings page tells the signed-in admin why.
- **A generated event (DM-MODE-4):** the first page anyone opens seeds `demo_event` from the
  demo's own files with document 22's generator. It is a regional's qualifications, the size of
  2025ilch's (#440, decided 2026-12-01): 38 teams playing 11 each, so 70, scheduled as an event's
  are (SY-12), with no playoffs. The first 51 are scouted, as 2025ilch's first day played, with
  TBA-style results and component OPRs for those 51. The current match is the 52nd, so a
  visitor's record is the only one for its robot. The roster starts empty, and visitors add
  themselves. SPOT never asks TBA about the event (its key `demo` names no event and no season
  folder, so the active season reads it).
- **The 2025 game, with made-up teams (DM-MODE-4, #440, decided 2026-12-01):** a demo's active
  season is `config/demo/`, not `config/`, for the scouting screen, analysis and the generated
  event alike (CS-17). It is the 2025 game, a typical one that shows more of SPOT than 2026's,
  with the six errors and six warnings v4.2.0 shipped corrected; `config/seasons/2025` keeps them,
  as the oracle's input. The demo stays on it when a new game comes, so a new season asks
  nothing of it, and a test keeps it free of config:check findings as the schema changes. Its 38
  teams are numbered 99001 to 99038, which no FRC team has (the newest are near 11000), and have
  no nicknames, so nobody takes a made-up result for a real team's.
- **Signing in (DM-MODE-1):** the landing page shows the demo's join code, with a button that
  fills it in. Sign-in is otherwise the same as at an event.
- **Scouting alone (DM-MODE-2, RT-13):** visitors share the current match, as scouters do at an
  event. SPOT does what an admin would: everyone waiting with a robot is let in at once, and when
  the current match is over (submitted, and no connected scouter still holds a robot in it
  unfinished), the next one comes up. After the 70th, it goes back to the 52nd. The waiting
  screen says that at a real event scouters wait until six are ready, or until an admin lets them
  in, so nobody takes a demo's speed for the real thing, or a real event's wait for a fault.
- **The admin pages (DM-MODE-6):** open to look at without the password. Every change a visitor
  makes is refused with 403 and why. The team's own admin signs in with the password as anywhere
  else, may change anything, and resets the demo (AD-27).
- **The label (DM-MODE-5):** one component in the root layout (`demo-label.tsx`, replacing #218's
  copies) puts a "DEMO" tag in the corner of every page, over the scouting screen too, and a line
  saying what a visitor can do at the top of the admin and analysis pages. A page learns it is a
  demo from `/api/demo`, as demo mode is set when the server starts, not when it is built. The
  sign-in screen, the analysis pages' line and the tag's spoken label say that everything in it
  is made up: the teams, the matches and the results (#440).
- **One public demo (#440, decided 2026-12-01):** Team 3061 runs it for everyone, at
  spotdemo.team3061.org, so other teams don't run their own. It runs beside Team 3061's server on
  EC2, as a second pm2 app from the same release with its own port, database and password
  (`deploy/aws/README.md`, "The public demo beside it"), until that server becomes the event
  server. The Cloud Run recipe deploys one SPOT per project and has no demo option.

## Glossary

| Term                              | Meaning                                                                                                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **TMP / TeamMatchPerformance**    | One scouter's record of one robot in one match: metadata plus an action queue.                                                                                                                                     |
| **Action**                        | `{ id, ts, other? }` — a button id (possibly prefixed with the match phase/shift), the match time remaining in milliseconds when pressed, and optional extra data (e.g. field position).                           |
| **Action queue**                  | Ordered list of actions in a TMP. Temporary actions (`temp: true`) exist only client-side and are stripped on submit.                                                                                              |
| **Action id**                     | String identifier for a button; at runtime the recorded id is `<phasePrefix><buttonId>` (see document 05).                                                                                                         |
| **Layer**                         | One screen of buttons in the scouting grid. Layers are switched by time transitions or by executables.                                                                                                             |
| **Executable**                    | A named client-side behavior attached to a button (`layer`, `position`, `setVariable`, …) with `execute` and `reverse` (undo) hooks.                                                                               |
| **Variable**                      | Named client-side state in the scouting UI (`variables` in `match-scouting.json`), used for conditional layer rendering and the undo guard.                                                                        |
| **Transformer / DataTransformer** | A named function `(dataset, outputPath, options) => dataset` of type `tmp` or `team`, run in order from `analysis-pipeline.json`.                                                                                  |
| **Dataset**                       | `{ tmps: TMP[], teams: { [teamNumber]: object } }`; transformers add paths to tmps and teams.                                                                                                                      |
| **Module**                        | A frontend analysis widget class (`Stats`, `Bar`, `Pie`, …) configured in `analysis-modules.json`.                                                                                                                 |
| **Path**                          | Dot-separated key path (`averageScores.total`) resolved with `getPath` / created with `setPath`.                                                                                                                   |
| **Event code**                    | Human string `<tbaEventKey>_<label>` stored in the `events` collection; each has an ObjectId.                                                                                                                      |
| **Join code**                     | Six characters (`K7QF2M`) a device enters once to sign in and submit for an event (SEC-2, SEC-3a); not the event code. Named the event code until 2026-11-24.                                                      |
| **EVENT_NUMBER**                  | (v5) In `config.json`, the ObjectId hex string of the active event; v6 renames it `activeEventId` and selects by event code (document 21 §5); every TMP stores it as `eventNumber`. (Legacy v4 stored an integer.) |
| **TBA**                           | The Blue Alliance API v3 (matches, teams, score breakdowns, component OPRs).                                                                                                                                       |
| **FMS / FRC API**                 | FIRST Events API (used only for practice-match schedules).                                                                                                                                                         |
| **OPR / COPR**                    | Offensive Power Rating and TBA component OPRs (`/event/{key}/coprs`), keyed by human strings configured in `TBA_OPR_STRINGS`.                                                                                      |
| **Match string**                  | TBA match key, e.g. `2026mnwi_qm12`; manual schedule uses `2023temp_qN`; FMS practice uses `<eventKey>_pmN`.                                                                                                       |
| **Access code**                   | Single shared secret (`secrets.ACCESS_CODE`) sent as the `Authorization` header for admin/edit/setup/schedule pages.                                                                                               |
| **Demo mode**                     | (v5) `DEMO: true` — disables auth on admin pages, prevents deletes and sync writes, auto-enters matches immediately. v6 sets it with `SPOT_DEMO=true` as the server starts (DM-MODE-3, above).                     |
| **Scouter status**                | `NEW(0)`, `WAITING(1)`, `SCOUTING(2)`, `COMPLETE(3)`, `DISCONNECTED_BY_ADMIN(4)`.                                                                                                                                  |
| **Shift**                         | 2026-game concept: teleop alternates 25 s "active"/"inactive" shifts; the client prefixes action ids with `activeShift1`, `inactiveShift2`, etc.                                                                   |

## Page map (routes mounted by the server)

v5's routes. v6's are in document 11's [v6 routes](11-api-reference.md#v6-routes).

| Route                                                                                           | Purpose                                                          | Auth                                     |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------- |
| `/`                                                                                             | Scouting client (landing → form/waiting → match scouting)        | none                                     |
| `/analysis`                                                                                     | Analysis dashboard                                               | none                                     |
| `/admin`                                                                                        | Admin dashboard                                                  | access code (unless DEMO or no code set) |
| `/edit`                                                                                         | Edit/flag/delete scouting data                                   | access code                              |
| `/qrscanner`                                                                                    | Scan QR codes from offline scouters                              | none                                     |
| `/schedule`                                                                                     | Manual match schedule entry                                      | access code                              |
| `/setup`                                                                                        | Configuration wizard (also mounted at `/` when no config exists) | access code once one exists              |
| `/config/*.json`                                                                                | Serves configuration files to clients (secrets stripped)         | none                                     |
| `/executables.js`, `/analysis/modules.js`, `/analysis/modules.css`, `/analysis/transformers.js` | Server-generated client bundles                                  | none                                     |
| `/checklist`                                                                                    | Present in source but **not mounted** in `app.js` (dead code)    | —                                        |

**[A-7, A-10]** Google sign-in and the checklist page are dropped from the rewrite.
**[A-9]** The FRC Events (FMS) practice-match fallback is not used and may be dropped.
