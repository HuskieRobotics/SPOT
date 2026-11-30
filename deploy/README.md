# Deployment

SPOT v6 runs as plain Node: `npm ci && npm run build && npm start` (Next.js, port from
`PORT`, default 3000). Configuration comes from environment variables (`.env.example`).
**No Docker** (decided 2026-09-17): students develop and deploy with only Node 24 installed.

| Target                                                                                                                                                         | Who         | Recipe                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------ |
| AWS EC2: Node 24, `npm run build`, `next start` under pm2, nginx reverse proxy with TLS, MongoDB Atlas                                                         | Team 3061   | [`deploy/aws/`](aws/README.md) (#412)                                                |
| Google Cloud Run **from source** (`gcloud run deploy --source .`, buildpacks build the Node app in the cloud, no local Docker), single instance, MongoDB Atlas | other teams | `deploy/gcp/` (Phase 4; the v5 Cloud Run scripts remain on `main` / the `v5` branch) |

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
