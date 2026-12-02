# Deployment

SPOT v6 runs as plain Node: `npm ci && npm run build && npm start` (Next.js, port from
`PORT`, default 3000). Configuration comes from environment variables (`.env.example`).
**No Docker** (decided 2026-09-17): students develop and deploy with only Node 24 installed.

New to SPOT? The [Quickstart](../docs/quickstart.md) gets the database and the secrets ready,
helps choose between the two recipes below, and goes on to the first scouted match.

| Target                                                                                                                                                         | Who         | Recipe                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------- |
| AWS EC2: Node 24, `npm run build`, `next start` under pm2, nginx reverse proxy with TLS, MongoDB Atlas                                                         | Team 3061   | [`deploy/aws/`](aws/README.md) (#412)                                                       |
| Google Cloud Run **from source** (`gcloud run deploy --source .`, buildpacks build the Node app in the cloud, no local Docker), single instance, MongoDB Atlas | other teams | [`deploy/gcp/`](gcp/README.md) (#415): one script in Cloud Shell; secrets in Secret Manager |

Requirements the recipes must satisfy are in `docs/spec/10-setup-and-deployment.md` and
`docs/spec/15-rewrite-technology-direction.md` ("Hosting context"): single instance owning
in-memory state, reverse proxy configured for long-lived streaming responses, secrets via
environment, no provider-specific services for core function.

Whichever the target, check a deployed server through its proxy, the way phones reach it:
`npm run deploy:check -- https://<the server's address>` (#412). `GET /api/health` says whether
SPOT and its database answer, and which build is running.

A process manager must give SPOT time to stop: on SIGINT or SIGTERM, with
`NEXT_MANUAL_SIG_HANDLE=true` in its environment, SPOT closes the scouters' streams and saves the
registry within 8 s (`src/server/shutdown.ts`). Without that setting, Next waits for the streams,
which never end on their own.

## Backups (#449)

Once a phone has sent a match, SPOT's database holds the only copy, and the free Atlas tier keeps
no backups (ST-15). A backup is one file, `spot-backup-<date and time>.json.gz`, with everything
in the database: every event, record, schedule, scouter and setting.

**Make one:**

- **On the settings page** (`/admin/settings`), press **Download a backup**. At an event, do it
  at the end of each day, and keep the file on a laptop.
- **On EC2**, a timer makes one every 15 minutes (`deploy/aws/README.md`, "8. Backups").
- **From a computer** with a copy of the repository, with the database's address typed where it
  doesn't show, as for the migration below:

  ```sh
  read -rs MONGODB_URI && export MONGODB_URI
  npm run backup -- backups
  ```

**Keep it safe.** A backup holds every scouter's name. Keep it on the server, or on an admin's
laptop. Never commit one: git ignores `backups/` and every `spot-backup-*` file. Never put one in
a shared folder, or send one by email or chat.

**Restore one** into a new database. A restore refuses a database that holds anything, so it never
mixes a backup with other data.

1. In a terminal, give it the new database's address: the cluster's, as in `MONGODB_URI`, with a
   new name after `.mongodb.net/`, such as `spot-restored`:

   ```sh
   read -rs MONGODB_URI && export MONGODB_URI
   ```

2. A dry run, which checks every document and says what it would write. Nothing is written yet.

   ```sh
   npm run restore -- spot-backup-2026-12-02T01-15-00Z.json.gz
   ```

3. The same command with `--write`.
4. To look at it, run `npm run dev` in the same terminal, and open
   `http://localhost:3000/analysis`: its events are there. The terminal's `MONGODB_URI` comes
   before the one in `.env.local`.
5. To make it the server's database, put that address in the server's `MONGODB_URI`. On EC2,
   that is `/srv/spot/shared/spot.env`, then `pm2 restart spot`. On Cloud Run, run the script
   again and type it at the connection string's question.

## Moving from v5 (the cutover, #416)

v6 needs a database of its own. v5 and v6 have collections with the same names, so never point v6
at v5's database (the migration refuses to). v5 kept a database per season; v6 keeps them all in
one, with the events' codes telling them apart.

For each season to keep (2025 and 2026), from a computer with a copy of the repository:

1. Put both addresses in the terminal's environment, typed where they don't show, as
   `deploy/aws/README.md` step 7 does for the admin password. `npm run migrate` reads them from
   that terminal only, never from `.env.local`, so it writes only where you just said:

   ```sh
   read -rs V5_MONGODB_URI && export V5_MONGODB_URI   # that season's v5 database
   read -rs MONGODB_URI && export MONGODB_URI         # v6's database
   ```

2. A dry run, with that season's configuration: `config/seasons/2025/match-scouting.json` for
   2025, `config/match-scouting.json` for 2026.

   ```sh
   npm run migrate -- --from-database --config config/seasons/2025/match-scouting.json \
     --season 2025 --out migration-2025
   ```

   It writes nothing. Check its report: no invalid documents, no unknown action ids, the scouter
   spellings it merged, and "every v5 record is accounted for". Records with no match, no team or
   no event are left out and listed. A season's v5 database also gathered training on older
   games and tests of the next season's configuration: `--season <year>` leaves out events whose
   code starts with another year, and records submitted in another year. To leave out a test event
   or a misspelled one, add `--skip-event <its code>` for each, or name the events to keep with
   `--event <its code>` for each. `--out` keeps the report as `report.json`, in a folder git
   ignores, because it holds students' names.

3. The same command with `--write`. Then run it again: it should write nothing more ("wrote 0").

4. In v6: the analysis page shows the season's events. On the edit page, merge each scouter
   rebuilt from v5 into their student ID once they have one (SEC-6a).
   If one scouter's spots sit off the field on an event's heatmaps, their device measured taps
   wrongly in v5 (F-31): remove that scouter's positions at that event with
   `npm run positions:clear -- --event <code> --scouter <id>` (a dry run first, then `--write`).

Then switch: choose v6's active event on its admin page, and give the scouters v6's address and
join code. v5 can keep running until the season is checked. A record scouted in v5 after the
migration comes over when the migration runs again; nothing already there is written twice, and
nothing an admin deleted in v6 comes back.

## The public demo (#374, #440)

A demo lets another team try SPOT with nothing to install: they open it, scout a match, and see it
in analysis (docs/spec/01, DM-MODE-1 to DM-MODE-6). Team 3061 runs one for everyone at
[spotdemo.team3061.org](https://spotdemo.team3061.org), so your team doesn't need its own.

A demo is a second deployment, never the team's own server:

- **`SPOT_DEMO=true`** in its environment. SPOT reads it as it starts; nothing turns demo mode on
  or off while it runs.
- **Its own, empty database:** the same Atlas cluster will do, with another database name after
  `.mongodb.net/` in its `MONGODB_URI`, such as `spot-demo`. The database user needs the same
  roles on it as on the team's (Atlas, Database Access). Demo mode refuses a database that holds
  any other event, and stays shut until it has checked: pointed at the team's database by
  mistake, it shows nothing, and the settings page says why.
- **Its own `SPOT_ADMIN_PASSWORD`:** visitors don't need it, as they may look at every admin page
  but change nothing. The demo's admin signs in with it to reset the demo.
- **No `TBA_API_KEY`:** the demo's event is made up, and SPOT never asks TBA about it.
- **Its own game, in `config/demo/`:** the 2025 game, a typical one, with the errors v4.2.0
  shipped corrected. A demo reads these files as its active season, whatever game the team's
  server plays, and keeps them when a new game comes. Its 38 teams are numbered 99001 to 99038,
  which no FRC team has, so nobody takes a made-up result for a real team's. Every page says it
  is a demo, and the sign-in screen and analysis pages say that everything in it is made up.

Team 3061's runs on the same EC2 instance as its own server, from the same release
([`deploy/aws/`](aws/README.md), "The public demo beside it").

The first page anyone opens makes the demo's event, `demo_event`, the size of a regional
(2025ilch's): 38 teams playing 11 qualifications each, 70 in all, scheduled as an event's are.
The first 51 are scouted, as 2025ilch's first day played, so the analysis pages have every team to
show. The landing page shows the join code. A visitor who signs in goes into the 52nd match at
once, and into the next one when they submit. The waiting screen explains that at a real event,
scouters wait until six are ready, or until an admin lets them in.

To clear what visitors added, the demo's admin opens **Settings**, follows its link to sign in
with the demo's admin password, and presses **Reset the demo**. Reset it too after an update that changes `config/demo/`.
