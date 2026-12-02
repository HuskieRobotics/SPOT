# SPOT on Google Cloud Run (other teams)

This recipe puts SPOT v6 on Google Cloud Run. One script, run in Cloud Shell in your browser, does
the work: it asks for what it needs, builds SPOT in Google's cloud and starts it. Nothing is
installed on your computer, and there is no Docker. The first time takes about half an hour,
most of it setting up the accounts below.

What runs where:

- **Cloud Run** runs SPOT, one copy of it, at an HTTPS address such as
  `https://spot-abc123-uc.a.run.app`. Phones need HTTPS to install SPOT and use the camera, and
  Cloud Run gives it with no setup. Between events no one is connected, so Cloud Run stops SPOT,
  and it costs nothing; the first visit starts it again in a few seconds.
- **Secret Manager** keeps the three secrets. Only SPOT's service can read them.
- **MongoDB Atlas** keeps the data.

## What you need first

- A Google Cloud project, with billing linked, and you its Owner. Billing needs a card, but a
  team's season usually stays within the free allowances ("Costs", below).
- A MongoDB Atlas cluster. The free one (M0) is enough. In Atlas:
  - **Database Access**: a database user with the role **Atlas admin**, or readWrite and dbAdmin
    on SPOT's database. A new version of SPOT may update its collections' rules, which needs
    dbAdmin. Give it a long password.
  - **Network Access**: add `0.0.0.0/0` (access from anywhere). Cloud Run has no fixed address to
    add instead; the user's password protects the data.
  - The cluster's **Connect**, then **Drivers**: copy the connection string. Put the user's name
    and password where it has placeholders, and add `spot` after `mongodb.net/`, so it reads
    `mongodb+srv://user:password@cluster0.xxxxx.mongodb.net/spot?retryWrites=true...`. Without
    `spot`, SPOT keeps its data in a database named `test`.
- A TBA read API key: thebluealliance.com, **Account**.
- An admin password you choose, at least 8 characters. The scouting admins type it to sign in.

## 1. Open Cloud Shell

Go to [shell.cloud.google.com](https://shell.cloud.google.com) and sign in with the account that
owns the project. A terminal opens in the browser, with `gcloud` and `git` ready.

## 2. Get SPOT

```sh
git clone --branch v6 https://github.com/HuskieRobotics/SPOT.git
cd SPOT
```

If your team has its own fork, clone that instead.

## 3. Deploy

```sh
./deploy/gcp/deploy.sh
```

It asks, in order:

1. the project, if Cloud Shell has none chosen;
2. the region, `us-central1` unless you choose another. Use one near you, and the same one every
   time;
3. to confirm;
4. the three secrets: the connection string, the admin password and the TBA key. What you type
   does not show. It checks each one, and says what is wrong with a string that names no
   database or still has a placeholder.

Then it:

- turns on Cloud Run, Cloud Build, Artifact Registry and Secret Manager in the project;
- lets the project's default service account build and run SPOT (the Cloud Run Builder role, and
  reading the three secrets);
- builds SPOT from this folder and deploys it, which takes 5 to 10 minutes;
- asks the new server's health check whether SPOT and its database answer.

It ends with SPOT's address. Open it and sign in at `/admin` with the admin password, then create
the event. `/admin/settings` shows every secret set, the database and TBA answering, and the
version.

## 4. Check it

In Cloud Shell, in the same folder. The check needs Node 24 and the repository's tools, which the
deploy did not install. Install them the first time (2 to 3 minutes; Cloud Shell keeps them):

```sh
cd ~/SPOT
nvm install 24
MONGOMS_DISABLE_POSTINSTALL=1 npm ci
```

Without them, the check stops at once with `tsx: command not found`. In a later Cloud Shell
session, run `nvm use 24` before the check.

Then give it the admin password at a prompt that hides it, so it can sign in and check the admin
cookie (`deploy/aws/README.md` step 7 says why never to type it in a command), and run it:

```sh
read -rs SPOT_ADMIN_PASSWORD && export SPOT_ADMIN_PASSWORD
npm run deploy:check -- https://spot-abc123-uc.a.run.app
```

It takes about 90 seconds, and checks what phones depend on: SPOT and its database answer, HTTP
goes to HTTPS, a stream arrives as it is sent and stays open, and the admin cookie is `Secure`.
Any computer with Node 24 and a copy of the repository can run it the same way, after `npm ci`.

## Updating

```sh
cd ~/SPOT
git pull
./deploy/gcp/deploy.sh
```

Press Enter at each secret to keep it. Cloud Run builds the new version while the old one keeps
serving, switches to it once it answers, then stops the old one: SPOT saves the scouters'
assignments, and their phones reconnect within seconds. At an event, update between matches.

The season's configuration files are part of what is deployed. Change them in the repository, as
the Configuration Guide describes, and update.

To change a secret, run the script and type the new value at its question.

## Going back

In the console, **Cloud Run**, the `spot` service, **Revisions**: choose the version before,
**Manage traffic**, and give it 100%. Each version keeps its own code; all of them read the newest
secrets.

## Logs

In the console, **Cloud Run**, the `spot` service, **Logs**.

## Backups

Once a phone has sent a match, the database holds the only copy, and the free Atlas tier (M0)
keeps no backups. Cloud Run keeps no files, so it cannot run a backup on a timer as the EC2
recipe does. Instead:

- at the end of each event day, sign in at `/admin/settings` and press **Download a backup**, and
  keep the file on a laptop;
- or make one from a computer with `npm run backup`;
- or move the cluster to a paid Atlas tier, which takes its own snapshots.

`deploy/README.md`, "Backups", says how to make one, where to keep it, and how to restore it.

## Costs

Checked on 2026-11-29; prices change, so see [Cloud Run pricing](https://cloud.google.com/run/pricing)
and [Secret Manager pricing](https://cloud.google.com/secret-manager/pricing).

- **Cloud Run** charges for the time SPOT is handling requests. At an event, each signed-in phone
  keeps one open, so SPOT is busy the whole day: about 36,000 vCPU-seconds and 36,000
  GiB-seconds for ten hours. Each month the first 180,000 vCPU-seconds and 360,000 GiB-seconds
  are free (in regions such as `us-central1`), so about five full event days. A day beyond that
  costs about a dollar. Between events SPOT is stopped and costs nothing.
- **Secret Manager**: three secrets, within the six free versions. The script destroys a secret's
  old version when you replace it.
- **Artifact Registry** keeps each version Cloud Run built, a few hundred MB each. Past the free
  0.5 GB, storage costs about $0.10 per GB a month. Delete old ones in the console (**Artifact
  Registry**, `cloud-run-source-deploy`) now and then.
- **Cloud Build** charges for build minutes past its free monthly allowance; a deploy builds for
  a few minutes.
- **MongoDB Atlas** M0 is free.

Set a budget alert (**Billing**, **Budgets & alerts**), such as $10 a month, to hear of anything
unexpected.

## When the database does not answer

The settings page, the health check and the script all show the database's error and what to
fix:

| The error says                           | What to fix                                                                               |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| `querySrv ENOTFOUND`                     | The cluster's address in the connection string doesn't exist. Copy it from Atlas again.   |
| `The database did not answer within 3 s` | Atlas doesn't let Cloud Run in: add `0.0.0.0/0` in Atlas, **Network Access**.             |
| `SSL alert number 80`                    | The same: Atlas turns away an address its **Network Access** list doesn't have.           |
| `bad auth` or `authentication failed`    | The user name or password in the string is wrong, or the password needs percent-encoding. |
| `MONGODB_URI is not set`                 | The secret is missing: run the script again.                                              |

Then run the script again, typing the corrected string at its question.

## Why the settings are what they are

The script's `gcloud run deploy`, and `tests/unit/deploy.test.ts` keeps these from changing by
mistake:

- **`--max-instances 1`.** The registry of scouters and their robots lives in one process's memory
  (AR-21). A second instance would have a second registry.
- **`--timeout 3600` and `--concurrency 1000`.** Each signed-in phone holds a stream open (ADR
  0001). Cloud Run ends a request after its timeout, so a stream lasts an hour and the phone
  reconnects, which the stream absorbs. Every phone's stream counts against the concurrency.
- **`--min-instances 0`.** No one is connected between events, so SPOT stops. The registry is
  saved as it stops and read when it starts (DV-15).
- **`NEXT_MANUAL_SIG_HANDLE=true`.** Cloud Run gives a process 10 seconds after SIGTERM. Next's own
  handler waits for every stream to close, which they never do; SPOT's closes them, saves the
  registry within 8 s, and exits (`src/server/shutdown.ts`).
- **`--cpu-boost`** starts SPOT faster after it has stopped. **`--memory 1Gi`** leaves room for
  the analysis data.
- **`GOOGLE_NODEJS_VERSION`** pins the build to Node 24 (`.nvmrc`); `package.json` allows any newer
  one. **`MONGOMS_DISABLE_POSTINSTALL=1`** skips downloading the MongoDB the tests use.
- **`.gcloudignore`** sends only what the build needs, about 4 MB, never the secrets in `.env`
  files or `config/config.json`, and not the tests, the oracle's data or the docs.
