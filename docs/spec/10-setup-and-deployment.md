# 10 — Setup Wizard, Configuration Lifecycle, Deployment, Migration

## First-run flow

- **ST-1** With no `config/config.json`, every request to `/` renders the setup wizard and no
  other routes exist. No access code is required (`REQUIRE_ACCESS_CODE` false).
- **ST-2** With a config present, the wizard is served at `/setup` and requires the access code
  if one is set (`GET /setup/api/auth`).
- **ST-3** The setup page unregisters all service workers on load.

## Setup form (fields, in order)

1. **Access Code** (required) — explanatory text that it is needed for admin and config.
2. **MongoDB Setup** — Database URL (required), with example
   `mongodb+srv://<username>:<password>&<clusterurl>/myFirstDatabase?retryWrites=true&w=majority`.
3. **TheBlueAlliance Setup** — TBA API Key (required), with an embedded tutorial video
   (`/img/TBA_API_KEY.webm`).
4. **FIRST Robotics Setup** — FRC API username and key (marked required in HTML but optional
   in practice; empty values are omitted from the config).
5. **Google Sign-In Setup (Coming Soon, optional)** — disabled Client ID / Client Secret inputs.
6. **Event Setup** — TBA Event Key (required) with tutorial video (`/img/TBA_EVENT_KEY.webm`);
   Event Number `<select>` of existing event codes plus a **Generate event code** button.
7. **Demo Mode** toggle.
8. **Switch Scouting Zone Buttons Location** toggle (`SWAP_ZONE_BUTTON_LOCATIONS`).
9. **TheBlueAlliance OPR Strings** — a list of text inputs (one per key) with **Add OPR
   String**, a screenshot of 2026 COPR keys, defaults pre-filled (CF-3).
10. Hidden `VERSION = "1.0"`.
11. **Submit**.

## Setup behaviors

- **ST-4** On load with a valid code, `GET /setup/api/config` returns the current config with
  `EVENT_NUMBER` translated from ObjectId to its event code string; the form is prefilled.
- **ST-5** Event dropdown: `GET /setup/api/events` (header `database-url` JSON
  `{ databaseURL }`, defaulting to the saved URL) lists `events.code` sorted descending.
  Selecting/blurring a code sets the TBA Event Key to the part before `_` if it differs.
- **ST-6** Generate event code: requires a TBA Event Key; prompts "Enter new event name:";
  candidate = `<key>_<name>`; `POST /setup/api/createEventCode { databaseURL, eventCode }`
  → `201` created, `409` already exists (alert), otherwise alert with the error; on success
  the option is added and selected.
- **ST-7** Submit builds `{ secrets: {...}, ...rest }` from the form (empty values omitted;
  secret keys: `ACCESS_CODE`, `DATABASE_URL`, `TBA_API_KEY`, `GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`, `FMS_API_KEY`, `FMS_API_USERNAME`), sets `DEMO` and
  `SWAP_ZONE_BUTTON_LOCATIONS` booleans from the toggles and `TBA_OPR_STRINGS` from the
  inputs (`string_1..N`), and POSTs `{ ACCESS_CODE: <code used to sign in>, config }` to
  `/setup/api/config`.
- **ST-8** Server validation, in order: access code (if required) → try MongoDB connection
  (`DATABASE_URL failed to connect!`) → try TBA `GET /team/frc3061` with the key
  (`Invalid TBA_API_KEY!`) → translate `EVENT_NUMBER` code to ObjectId (must exist) → default
  `DEMO=false` if absent → write `config/config.json` (unformatted JSON) → respond
  `{ success: true }` → `process.exit()`.
- **ST-9** Client shows "Config Saved — Restart the server then reload to complete setup" with a
  Reload action, or "Config Not Saved" with the reason.

## Event code lifecycle

- Event codes are created only through the wizard (or directly in MongoDB). Data for an event
  is isolated by `eventNumber`; the analysis page can browse any event via the dropdown; the
  scouting client always writes to the configured event.
- The recommended season workflow (README): create a new database per season; use a new event
  code per event (and labels such as `official`, `practice`, `debugging`). **v6:** one database
  keeps every season (NF-11, decided 2026-11-29); event codes and labels are as before.

## Migration from SPOT v4

- **ST-10** v4 stored `eventNumber` as an integer and `EVENT_NUMBER` as a number. v5 detects a
  numeric `EVENT_NUMBER` at boot and removes it (forcing re-selection in setup) and detects
  TMPs without `eventNumber` in the admin page (modal with migration guide link).
- **ST-11** `src/lib/databaseMigrator.js` is a manual script: connect with the config URL,
  print distinct `eventNumber` values, then (after editing the arrays in the file) convert
  integer `eventNumber`s to the ObjectIds of the matching event codes using an aggregation
  update. Not wired to any route.

**v6 (#416):** ST-10 and ST-11 are replaced by the v5 → v6 migration, `npm run migrate`
(document 21 §3). It reads a season's v5 database, or a `mongoexport` of it, and writes v6's
collections, insert only, so it can run again; a dry run writes nothing. v4-era data is out of
scope (DM-7g). The cutover is in `deploy/README.md`.

## Running locally

- `npm i`, `npm start` (nodemon `src/app.js`), open `http://localhost:8080/`.
- VS Code launch configs: "SPOT Server" (npm start), "SPOT Client Chrome/Firefox" against
  `http://localhost:8080`.
- Prettier is the formatter (`.prettierignore` present).

## Docker / Google Cloud Run (`deploy/gcp`)

- **ST-12** Dockerfile: `node:18-slim`, `npm ci --omit=dev`, copies `src/` and `config/`,
  `PORT=8080`, `CMD node src/app.js` (nodemon not used in production).
- **ST-13** `deploy.sh` (local gcloud) and `cloudshell/deploy.sh`: enable Run/Build/Storage/
  Artifact Registry APIs; wait for service accounts; grant IAM roles; create a `gcr.io`
  Artifact Registry repo; create a GCS bucket `<project>-spot-config` seeded with all
  `config/*.json` **except** `config.json`; build with Cloud Build; deploy with
  `--allow-unauthenticated --port 8080 --session-affinity --min-instances 0 --max-instances 1
--memory 512Mi --cpu 1 --timeout 300 --execution-environment gen2` and the bucket mounted at
  `/app/config` so the wizard's `config.json` persists across revisions. Region default
  `us-central1`; env overrides `GCP_REGION`, `CLOUD_RUN_SERVICE`, `CONFIG_BUCKET`.
- **ST-14** After deploy, the operator visits the service URL to run `/setup`; because the
  process exits after saving, Cloud Run restarts the container.

## Rewrite hosting targets (decided 2026-09-16)

- **AWS EC2** (Team 3061's own deployment) and **Google Cloud** (other teams) are the two
  supported targets for the rewrite; serverless platforms are out of scope. Requirements
  this imposes on the rewrite: plain Node with no Docker (revised 2026-09-17; students'
  school computers have Node 24 only), settings stored in MongoDB and
  secrets in environment variables instead of a writable config directory, single-instance
  operation on both clouds, a reverse proxy configured for long-lived streaming responses,
  and deploy recipes under `deploy/aws` and `deploy/gcp`. Details in document 15.

**[A-48]** Team 3061 runs bare Node behind nginx on EC2 (Docker acceptable) with MongoDB Atlas;
Atlas is the database on every cloud. **[A-43]** GCP must remain easy for other teams; AWS
may require manual steps. **[A-15]** Restart-to-apply is acceptable but hot reload is nicer.
**[A-32]** The maintainer asks for a recommendation on a more secure yet easy first-run
workflow; see document 12, "Resolved decisions", R-32.

**v6: first run and the settings page (#413, decided 2026-11-29).** R-32 replaces the setup
wizard (ST-1 to ST-9, ST-14):

- **Secrets stay in the environment**, on every cloud: `MONGODB_URI`, `SPOT_ADMIN_PASSWORD` and
  `TBA_API_KEY`. Each recipe sets them (`/srv/spot/shared/spot.env` on EC2, the service's
  variables on Cloud Run), and a student's computer uses `.env.local`. No page accepts one (S-2,
  S-3). The database's address cannot live in the database, and Cloud Run keeps no file a page
  could write, so `MONGODB_URI` and the admin password are environment-only by necessity. The
  maintainer decided that the TBA key, which R-32 allowed the page to save in MongoDB, stays
  there too: a team on Cloud Run types it into the same form as the other two, and one place for
  every secret is simpler. Entering it on the page could be added later without changing the
  rest. For a team with little deployment experience, the Cloud Run recipe (#415) should ask for
  the three values and set them, as ST-14's visit to `/setup` used to.
- **ST-1 (v6).** With no `MONGODB_URI`, or a database that does not answer, every route that
  needs the database answers 503 with `error` `database-not-set` or `database-unreachable` and a
  message in plain words, never a 500 (`src/lib/refusal.ts`). Every page shows a notice saying
  which, linking to the settings page (`src/components/server-notice.tsx`, from `/api/health`).
  It asks again every 15 s, and goes when the database answers. With no connection it says
  nothing: the offline pages say so themselves.
- **The settings page**, `/admin/settings`, replaces ST-2 to ST-7 and ST-9. It changes nothing;
  it shows:
  - whether each secret is set, never its value (SEC-4); an error that quotes one has it removed;
  - whether the database answers, and the name SPOT keeps its data under, with a warning for
    `test`, which MongoDB uses when the connection string names no database; when it doesn't
    answer, the driver's error and what to fix (the table in `deploy/aws/README.md`);
  - a warning when SPOT could not update a collection's validator because the database user
    lacks the dbAdmin role (#414), with what to do;
  - whether TBA accepts the key;
  - what `config:check` finds in the active season and each kept one (TR-10), with the pipeline
    run on generated matches, checked again only when a file changes;
  - the version and build.

  The event, its join code, the start rules and the field's orientation stay on the admin page
  (#357, #371) and apply at once (DV-13). A secret takes effect when SPOT restarts.

- **ST-8 (v6).** The same checks, on the settings page rather than before saving: the database
  is pinged within 3 s, and TBA's `/status`, which any valid key may read, replaces
  `/team/frc3061`.

Tests: `tests/unit/settings.test.ts` (ST-1, ST-8) and `tests/e2e/settings.spec.ts` (the setup
journey of T-7).

**v6: the EC2 recipe (#412, decided 2026-11-27).** `deploy/aws/README.md` takes a student from
an empty AWS account to SPOT on HTTPS. It replaces ST-12 for EC2; ST-13 and ST-14 are the Cloud
Run recipe (#415).

- **pm2** runs SPOT (maintainer, 2026-11-27: the team already uses it), from
  `deploy/aws/ecosystem.config.cjs`:
  - one process in fork mode, because the registry lives in its memory (AR-21);
  - bound to 127.0.0.1, so only nginx reaches it;
  - secrets read by Node's `--env-file` from `/srv/spot/shared/spot.env`, outside every release
    (ADR 0003), and from there only: pm2's `filter_env` keeps a terminal's exported
    `MONGODB_URI`, `SPOT_` and `TBA_` variables, which Node would prefer, from reaching SPOT
    (#463).
- **Stopping cleanly** (DV-15, DV-16). On SIGINT or SIGTERM, Next's own handler waits for every
  open connection to close, and a scouter's stream never closes on its own. So pm2, which kills a
  process 1.6 s after SIGINT unless told otherwise, would kill SPOT before the registry's last
  changes were saved. The recipe therefore sets `NEXT_MANUAL_SIG_HANDLE=true` and `kill_timeout`
  10 s, and `src/instrumentation.ts` installs `src/server/shutdown.ts`. On the signal, it closes
  the streams without signing anyone out, saves the registry within 8 s, and exits. Phones
  reconnect to the next process by themselves. Requests in flight are cut off, and every client
  sends again (OF-2).
- **Releases.** `deploy/aws/update.sh` builds each version in its own folder,
  `/srv/spot/releases/<date>-<commit>`, while the running one serves. It then switches the link
  `/srv/spot/current` and restarts. If the new build doesn't answer `/api/health` within two
  minutes, it goes back by itself. `rollback.sh` goes back by hand. The newest three releases are
  kept. The season's configuration files are part of the release (CS-17), so a configuration
  change goes through the repository.
- **nginx** (`deploy/aws/nginx/spot.conf`):
  - HTTPS from certbot, with HTTP sent to HTTPS;
  - the scouters' streams unbuffered, with an hour's read timeout (ADR 0001);
  - `X-Forwarded-Proto` on every request, for the admin cookie's `Secure` flag (SEC-4a). No
    location sets a header of its own, which in nginx would drop the server's.
- **`GET /api/health`** says whether SPOT and its database answer, and which build is running.
  When the database doesn't answer, it says what to fix (`hint`, #413).
- **`npm run deploy:check -- <address>`** checks a server through its real proxy. A test stream,
  `/api/scouter/stream/check`, goes through the same proxy location as the scouters' streams. The
  check fails, saying what to fix, when:
  - the health check doesn't answer;
  - HTTP isn't sent to HTTPS;
  - the stream is buffered, or cut off within 70 s by quiet gaps of 25 s;
  - with the admin password in the environment, the admin cookie isn't `Secure`.
- **The public demo beside it (#440, decided 2026-12-01).** Team 3061's demo (document 01) runs
  on the same instance when `/srv/spot/shared/spot-demo.env` holds its secrets (`SPOT_DEMO=true`,
  its own database and admin password, no TBA key). `ecosystem.config.cjs` then adds a second
  app, `spot-demo`, on port 3001, with every other setting as SPOT's, and
  `deploy/aws/nginx/spot-demo.conf` is `spot.conf` with the demo's name, upstream and port.
  `update.sh` restarts both from the same release and checks each on its port; a demo that alone
  doesn't answer is reported, and SPOT keeps the new release. `rollback.sh` moves both back. Two
  copies of SPOT fit a t3.small, and a build uses the swap file. The demo comes off before the
  instance becomes the event server.

Tests: `tests/unit/deploy.test.ts`, and the shutdown test in `tests/unit/transport.test.ts`.

**v6: the Cloud Run recipe (#415, decided 2026-11-29).** `deploy/gcp/README.md` takes another
team from a Google Cloud project to SPOT on Cloud Run. It replaces ST-12 to ST-14: no Dockerfile,
no bucket for `config.json`, and no visit to `/setup` after the deploy.

- **One script, `deploy/gcp/deploy.sh`, run in Cloud Shell**, for the first deploy and every
  update. As v5's did, it asks for what it needs: the project (when Cloud Shell has none), the
  region (default `us-central1`, remembered), a confirmation, and the three secrets, typed
  without showing. It checks each: a connection string must start `mongodb://` or
  `mongodb+srv://`, have no placeholder left, and name its database (else SPOT would use
  `test`); the admin password has at least 8 characters; the TBA key at least 16. On a later run
  Enter keeps a secret.
- **Secrets in Secret Manager** (`spot-mongodb-uri`, `spot-admin-password`, `spot-tba-api-key`),
  read by the service as `:latest`. A value goes in by stdin, never on a command line. A new one
  becomes the only version, older ones destroyed, which keeps the three within the six free.
  Only the project's default service account, which runs SPOT, may read them. The names are
  fixed, so the script deploys one service, `spot`, per project: a second would share and replace
  the first one's secrets. Other teams try SPOT on Team 3061's public demo instead of deploying a
  demo of their own (#440).
- **Roles.** The script turns on Cloud Run, Cloud Build, Artifact Registry and Secret Manager, and
  gives the Compute Engine default service account, which builds and runs a source deploy, the
  Cloud Run Builder role. The person running it is the project's Owner.
- **The deploy** is `gcloud run deploy --source .`, built by Google's buildpacks:
  - `--max-instances 1`, because one process owns the registry (AR-21);
  - `--timeout 3600` and `--concurrency 1000`: every signed-in phone holds a stream (ADR 0001),
    which reconnects each hour;
  - `--min-instances 0`: SPOT stops between events, saving the registry (DV-15);
  - `NEXT_MANUAL_SIG_HANDLE=true`: Cloud Run allows 10 s after SIGTERM; npm, which starts SPOT,
    passes the signal on;
  - `--cpu-boost`, 1 vCPU and 1 GiB;
  - build variables `GOOGLE_NODEJS_VERSION=24.x.x` (from `.nvmrc`; `engines` allows newer) and
    `MONGOMS_DISABLE_POSTINSTALL=1`.
- **`.gcloudignore`** uploads what the build needs, about 4 MB: never `.env` files or
  `config/config.json`, and not the tests, tools, docs or scripts. Built alone, that set installs
  and builds.
- **It confirms the deploy** with the health check (#412) and says what to fix when the database
  does not answer. Atlas must allow `0.0.0.0/0`: Cloud Run has no fixed address.
- **Going back** is Cloud Run's revisions; **costs** are in the recipe: within the free allowances
  for about five full event days a month, then about a dollar a day; nothing between events.

Tests: `tests/unit/deploy.test.ts` runs the script against stand-ins for `gcloud` and `curl`.
Run on a Google Cloud project (2026-11-30): the script deployed SPOT, and `npm run deploy:check`,
run in Cloud Shell, passed all four checks through Cloud Run's front end (ADR 0001).

## v6: backups (#449, decided 2026-12-01)

- **ST-15** SPOT's database can be backed up, and a backup restored, on every cloud. Once a phone
  has sent a match it keeps no copy (OF-2), the free Atlas tier keeps no backups, and nobody can
  scout a played match again.
  - **A backup is one file**, `spot-backup-<time>.json.gz`, with every collection SPOT keeps
    (document 21 §7). `npm run backup -- <folder>` writes one from the database at `MONGODB_URI`,
    read from the terminal's environment, never `.env.local`, as `npm run migrate` reads it.
  - **The settings page downloads the same file** (`GET /api/admin/backup`), so an admin at an
    event keeps one from the end of each day on a laptop with no terminal. It holds every
    scouter's name (SEC-8), so it is the admin's alone, on a demo too: the proxy refuses a demo's
    visitors, who may read the other admin routes (DM-MODE-6), and the route checks the session
    again itself.
  - **On EC2, a timer backs up every 15 minutes** into `/srv/spot/backups`, keeping every backup
    from the last day and the newest of each of the last 30 days (`deploy/aws/systemd/`,
    `deploy/aws/backup.sh`). The demo's database is not backed up: everything in it is made up.
    Cloud Run keeps no files: its recipe says to download one at the end of each event day, or
    to use an Atlas tier that takes snapshots.
  - **`npm run restore -- <file>`** writes a backup only into an empty database, and refuses one
    that holds anything, saying what it found. It checks every document against this SPOT's data
    model first, so a restore that would fail part-way writes nothing. Without `--write` it is a
    dry run, as `npm run migrate` is.
  - **Backups stay out of the repository:** `.gitignore` has `/backups/` and `spot-backup-*`.
  - Decided when #449 started: backups every 15 minutes, keeping a day of them and one a day for
    30 days; no copy to S3 for now (the admin's download is the copy off the instance); no paid
    Atlas tier; a restore never merges into a database with data.
  - Tests: `tests/unit/backup.test.ts`, which restores a backup of a database with a document in
    every collection and finds every document the same, types included; `tests/unit/deploy.test.ts`
    for the timer; the browser tests `tests/e2e/settings.spec.ts` (the download) and
    `tests/e2e/demo.spec.ts` (a demo's visitors are refused it).

## Other documented hosting paths (Quickstart) — **[A-44] no longer supported**

- Glitch import from GitHub (auto-installs and runs; complete setup form).
- AWS EC2 AMI "Huskie Robotics SPOT 1.0.1" with nginx + certbot + pm2 (`pm2 restart app`),
  local MongoDB at `mongodb://localhost:27017/spotDatabase?retryWrites=true&w=majority`.
- README mentions Render as the easy deployment target.
- MongoDB Atlas is the recommended database; local MongoDB Community Server works for dev.

**v6 (#446):** `docs/quickstart.md` replaces v5's Quickstart, a Google Doc. It takes a team from
nothing to its first scouted match: the public demo first, Atlas's free cluster, the three
secrets, then Google Cloud Run, recommended for most teams (A-43), or EC2, each through its
recipe, then the season's configuration and the first event. It links to the recipes and guides
rather than repeating them; `tests/unit/quickstart.test.ts` checks its links, commands, files and
the controls it names.

## Configuration change procedure (for configurers)

1. Edit `config/match-scouting.json`, `analysis-pipeline.json`, `analysis-modules.json` (or
   swap in an archived year file).
2. Restart the server (bundles for executables/modules are cached in memory; configs are
   fetched by clients on load).
3. On devices, reload the scouting/analysis pages; service worker caches refresh in the
   background (cache-first), so a second reload may be needed.

**v6:** the season's files ship with each release (CS-17), so a change is committed and
deployed: `deploy/aws/update.sh` on EC2 builds the release and restarts SPOT (#412). Devices take
the new files on their next online load (OF-8).
