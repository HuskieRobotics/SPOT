# SPOT on AWS EC2 (Team 3061)

This recipe sets up SPOT v6 on an EC2 instance, step by step. It takes about an hour the first
time. Afterwards, one command installs a new version, and one command goes back to the previous one.

What runs on the instance:

- **SPOT** itself, plain Node 24 (`next start`), kept running by **pm2**. pm2 restarts it after a
  crash and when the instance reboots.
- **nginx** in front of it, for HTTPS. Its certificate comes from Let's Encrypt (certbot).
- **MongoDB Atlas** holds the data. Nothing about the data lives on the instance, so a lost
  instance loses no scouting.

There is no Docker. Everything below is typed into a terminal on the instance, over SSH, unless it
says otherwise.

## What you need first

- Access to the team's AWS account, with permission to launch EC2 instances.
- A name for the server, such as `spot.example.org`, and access to that domain's DNS. Phones need
  HTTPS to install SPOT and to use the camera, and HTTPS needs a name.
- A MongoDB Atlas cluster, and its connection string for a database user that can read and write,
  with the dbAdmin role on SPOT's database too (or Atlas's built-in Atlas admin role). A new
  version of SPOT may update its collections' rules, which needs dbAdmin; the settings page says
  when it couldn't.
  The string ends with the database's name: `...mongodb.net/spot?retryWrites=true&w=majority`.
- A TBA read API key (thebluealliance.com, Account), and an admin password you choose.

If v5 already runs on an instance, give v6 its own instance. v6 needs Node 24, and changing the
Node version on v5's instance could break v5 during an event.

Wherever this page says `spot.example.org`, use your server's name.

## 1. Launch the instance (AWS console)

1. EC2, **Launch instance**: **Ubuntu Server 24.04 LTS**, type **t3.small** (2 GB of memory:
   building SPOT needs more than the 1 GB of a t3.micro), and a **20 GB** disk.
2. Key pair: use the team's, or create one and keep the `.pem` file safe.
3. Security group, inbound rules:
   - SSH (22) from your own IP address only;
   - HTTP (80) and HTTPS (443) from anywhere.

   Port 3000, where SPOT itself listens, stays closed: only nginx, on the same machine, talks to
   SPOT.

4. **Elastic IPs**: allocate one and associate it with the instance, so the address survives a
   restart.
5. In the domain's DNS, add an **A record** from `spot.example.org` to the elastic IP.
6. In Atlas, **Network Access**: add the elastic IP.

Connect: `ssh -i team-key.pem ubuntu@spot.example.org`.

## 2. Install the software (once)

```sh
sudo apt update && sudo apt upgrade -y

# Node 24 from NodeSource, the Node.js project's packages for Ubuntu
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs nginx certbot git

# pm2, and its log rotation, so logs never fill the disk
sudo npm install -g pm2
pm2 install pm2-logrotate

# 2 GB of swap, so a build never runs out of memory
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Check: `node -v` prints `v24.` and something, and `pm2 -v` prints a version.

## 3. SPOT's folders

```sh
sudo mkdir -p /srv/spot/releases /srv/spot/shared
sudo chown -R "$USER": /srv/spot
git clone --branch v6 https://github.com/HuskieRobotics/SPOT.git /srv/spot/repo
```

| Folder                      | What it holds                                                           |
| --------------------------- | ----------------------------------------------------------------------- |
| `/srv/spot/repo`            | A copy of the repository, which `update.sh` fetches new versions into   |
| `/srv/spot/releases/<id>`   | Each version built, named by date and commit; the newest three are kept |
| `/srv/spot/current`         | A link to the release that is running                                   |
| `/srv/spot/shared/spot.env` | The secrets, outside every release, so an update never touches them     |
| `/srv/spot/backups`         | The database's backups (step 8), outside every release                  |

The public demo, if it runs beside SPOT, adds `/srv/spot/shared/spot-demo.env` ("The public demo
beside it", below).

## 4. The secrets

```sh
nano /srv/spot/shared/spot.env
```

Write these three lines with your values (the names are in `.env.example`), then save:

```sh
MONGODB_URI=mongodb+srv://scout:PASSWORD@cluster0.ab1cd.mongodb.net/spot?retryWrites=true&w=majority
SPOT_ADMIN_PASSWORD=a long password the scouting admins will type
TBA_API_KEY=the key from thebluealliance.com
```

Copy `MONGODB_URI` from Atlas, never from the line above: the cluster's **Connect**, then
**Drivers**. Atlas's string has your cluster's own address (`cluster0.ab1cd.mongodb.net` above is
made up). Change two things in it:

- Put the database user's name and password (Atlas, **Database Access**) where the string has
  placeholders for them. A password of letters and digits only is simplest: characters such as
  `@ : / ? # %` must be percent-encoded in the string.
- Add `spot` after the `/` that follows `mongodb.net`, as above. Atlas's string has nothing
  there, and SPOT would then keep its data in a database named `test`.

```sh
chmod 600 /srv/spot/shared/spot.env
```

Only the `ubuntu` user can read it now. Never put these values in the repository.

## 5. HTTPS

Get the certificate while nginx still serves its default page, then put SPOT's configuration in
its place:

```sh
sudo certbot certonly --webroot -w /var/www/html -d spot.example.org \
  --deploy-hook "systemctl reload nginx"

sed 's/spot.example.org/YOUR.SERVER.NAME/g' /srv/spot/repo/deploy/aws/nginx/spot.conf |
  sudo tee /etc/nginx/sites-available/spot >/dev/null
sudo ln -sf /etc/nginx/sites-available/spot /etc/nginx/sites-enabled/spot
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

`sudo nginx -t` must print `syntax is ok` and `test is successful`. Always run it with `sudo`: the
certificate is readable only by root, so without `sudo` it fails with `Permission denied` on
`fullchain.pem`, however good the configuration is.

Until step 6 starts SPOT, the site answers **502 Bad Gateway**: nginx is running, with nothing
behind it yet.

certbot renews the certificate by itself before it expires, and reloads nginx when it does.

[`nginx/spot.conf`](nginx/spot.conf) explains each setting. The ones SPOT depends on:

- `/api/scouter/stream` is unbuffered and stays open for an hour (ADR 0001). Each signed-in
  scouter's phone holds one of these streams open. A buffered stream delays assignments, and a
  short timeout keeps cutting phones off.
- Every request carries `X-Forwarded-Proto`, so SPOT knows a request came over HTTPS and marks the
  admin cookie `Secure` (SEC-4a).

## 6. The first release

```sh
/srv/spot/repo/deploy/aws/update.sh
```

It builds SPOT in a new release folder, which takes a few minutes. Then it starts it with pm2 and
waits until the health check answers with the new build.

Then make pm2 start SPOT when the instance boots:

```sh
pm2 startup systemd
```

It prints one `sudo env PATH=...` command: copy it and run it. Then `pm2 save`.

Open `https://spot.example.org`. Sign in at `/admin` with the admin password, and create the event.

## 7. Check it

From your own computer, in a copy of the repository.

First give the check the admin password, so it can sign in and check the admin cookie. Type the
password at a prompt that hides it, never as part of a command: the terminal keeps every command
you type in a history file, so a password typed in one stays on the computer. Each line below
asks for the password, shows nothing as you type it, and keeps it in that terminal's environment
until you close the terminal.

macOS or Linux:

```sh
read -rs SPOT_ADMIN_PASSWORD && export SPOT_ADMIN_PASSWORD
```

Windows, in PowerShell:

```powershell
$env:SPOT_ADMIN_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host "Admin password" -AsSecureString)).Password
```

Type the password, press Enter, and then, in the same terminal:

```sh
npm run deploy:check -- https://spot.example.org
```

The check takes about 90 seconds. It checks four things:

- SPOT and its database answer;
- HTTP goes to HTTPS;
- a stream arrives as it is sent, and stays open past a minute with long quiet gaps;
- the admin cookie is `Secure`. Without the password, this line says `skipped`.

Each failure says what to fix.

## 8. Backups

The free Atlas tier keeps no backups, and once a phone has sent a match, the database holds the
only copy. A timer backs it up every 15 minutes into `/srv/spot/backups`, keeping every backup
from the last day and one a day for 30 days (ST-15):

```sh
sudo cp /srv/spot/repo/deploy/aws/systemd/spot-backup.service /etc/systemd/system/
sudo cp /srv/spot/repo/deploy/aws/systemd/spot-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now spot-backup.timer
```

Take the first one now, and look at it:

```sh
/srv/spot/current/deploy/aws/backup.sh
ls -lh /srv/spot/backups
```

It says how many documents each collection held, and names the file:
`spot-backup-<date and time>.json.gz`. Each holds the whole database, students' names included,
so they stay on the instance. For a copy off it, download one from the settings page at the end
of each event day (`deploy/README.md`, "Backups"), which also says how to restore one.

`systemctl list-timers spot-backup.timer` shows when the next one runs, and
`journalctl -u spot-backup -n 20` what the last ones said. The timer runs as `ubuntu`; on an
instance where SPOT runs as another user, change `User=` in `spot-backup.service` before copying
it. The demo's database, if the demo runs beside SPOT, is not backed up: everything in it is made
up.

## Updating

```sh
/srv/spot/repo/deploy/aws/update.sh          # the v6 branch
/srv/spot/repo/deploy/aws/update.sh my-branch # another branch, to try it
```

The running release keeps serving while the new one builds. To switch, SPOT stops: it saves the
scouters' assignments, and their phones reconnect within seconds. Then the new release starts. If
the new release doesn't answer within two minutes, the script goes back to the previous one by
itself, and prints the logs.

The script fetches the branch itself, so there is no `git pull` to run first. It leaves
`/srv/spot/repo` at the commit it deployed, on no branch: `git status` there says
`HEAD detached at` that commit. That is how it should be, and `git pull` there fails with "You
are not currently on a branch". Leave `/srv/spot/repo` to the script; to see what is running, type
`cat /srv/spot/current/RELEASE`.

At an event, update between matches. Phones keep scouting through the restart. Matches finished
during it are sent when their phone reconnects.

The season's configuration files are part of the release. To change them, change them in the
repository, as the Configuration Guide describes, and update. An edit made on the server is lost
at the next update.

If the public demo runs beside SPOT, the script restarts it from the same release and checks it
too. If the demo alone doesn't answer, the script says so and leaves SPOT on the new release.

## Going back

```sh
/srv/spot/repo/deploy/aws/rollback.sh
```

It starts the release before the running one, and the demo's too if it runs beside SPOT. Run it
again to go back one more. The newest three releases are kept.

## Logs and status

| To see                   | Type                                       |
| ------------------------ | ------------------------------------------ |
| Whether SPOT is running  | `pm2 status`                               |
| SPOT's log as it happens | `pm2 logs spot` (Ctrl+C to stop watching)  |
| The last 200 lines       | `pm2 logs spot --lines 200 --nostream`     |
| The health check         | `curl -s http://127.0.0.1:3000/api/health` |
| All of it, in a browser  | `https://spot.example.org/admin/settings`  |
| Which release is running | `cat /srv/spot/current/RELEASE`            |
| nginx's errors           | `sudo tail -n 50 /var/log/nginx/error.log` |
| The demo's log           | `pm2 logs spot-demo`                       |
| The demo's health check  | `curl -s http://127.0.0.1:3001/api/health` |
| The newest backups       | `ls -lt /srv/spot/backups \| head`         |
| What the backups said    | `journalctl -u spot-backup -n 20`          |

The log files themselves are in `~/.pm2/logs/`. pm2-logrotate rotates them at 10 MB and keeps 30.

## When the database does not answer

The settings page (`/admin/settings`), the health check, `update.sh` and `npm run deploy:check`
all show the database's error and what to fix. What it means:

| The error says                           | What to fix                                                                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `querySrv ENOTFOUND`                     | The cluster's address in `MONGODB_URI` doesn't exist. Copy the string from Atlas again (step 4).                              |
| `The database did not answer within 3 s` | Atlas doesn't let the server in. In Atlas, **Network Access**, add the elastic IP (step 1); the change takes a minute or two. |
| `SSL alert number 80`                    | The same: Atlas turns away an address its **Network Access** list doesn't have.                                               |
| `bad auth` or `authentication failed`    | The user name or password in `MONGODB_URI` is wrong, or the password needs percent-encoding (step 4).                         |
| `MONGODB_URI is not set`                 | `spot.env` has no `MONGODB_URI` line (step 4).                                                                                |

After changing `spot.env`, restart SPOT, which reads it as it starts, and ask again:

```sh
pm2 restart spot
curl -s http://127.0.0.1:3000/api/health
```

## Stopping and starting

`pm2 stop spot` and `pm2 start spot`. A stop saves the registry first, so scouters keep their
robots (`src/server/shutdown.ts`). pm2 waits up to 10 s for it (`kill_timeout` in
[`ecosystem.config.cjs`](ecosystem.config.cjs)). Don't use `pm2 kill` or `kill -9` during an
event: they don't wait.

## The public demo beside it

Team 3061's public demo, where other teams try SPOT (`deploy/README.md`, "The public demo"), runs
on the same instance as SPOT. It is a second pm2 app, `spot-demo`, started from the same release,
with its own name, its own database and admin password, and `SPOT_DEMO=true`. Two copies of SPOT
fit in a t3.small's memory, and a build, one at a time, uses the swap file.

Take the demo off, or move it to another instance, before this one becomes the event server. At
an event, the demo's visitors would share the processor with the scouters.

1. In the domain's DNS, add an **A record** from the demo's name, such as `demo.example.org`, to
   the same elastic IP.
2. Write the demo's secrets:

   ```sh
   nano /srv/spot/shared/spot-demo.env
   ```

   ```sh
   SPOT_DEMO=true
   MONGODB_URI=mongodb+srv://scout:PASSWORD@cluster0.ab1cd.mongodb.net/spot-demo?retryWrites=true&w=majority
   SPOT_ADMIN_PASSWORD=another long password, not SPOT's
   ```

   Use the same cluster and user as `spot.env`, with another database's name after `mongodb.net/`:
   `spot-demo`. Demo mode refuses a database that holds any other event. A string copied from
   `spot.env` with the name unchanged leaves the demo shut, and its settings page says why. There
   is no `TBA_API_KEY`: the demo's event is made up, and SPOT never asks TBA about it.

   ```sh
   chmod 600 /srv/spot/shared/spot-demo.env
   ```

3. Start it:

   ```sh
   /srv/spot/repo/deploy/aws/update.sh
   ```

   With `spot-demo.env` there, the script starts the demo beside SPOT and waits for both.

4. Its certificate, as in step 5, with the demo's name:

   ```sh
   sudo certbot certonly --webroot -w /var/www/html -d demo.example.org \
     --deploy-hook "systemctl reload nginx"
   ```

5. Its nginx site. certbot only fetches the certificate: until nginx has the demo's site, it
   doesn't answer HTTPS for the demo's name, and a browser says the site doesn't support a secure
   connection.

   ```sh
   sudo cp /srv/spot/repo/deploy/aws/nginx/spot-demo.conf /etc/nginx/sites-available/spot-demo
   sudo sed -i 's/demo.example.org/YOUR.DEMO.NAME/g' /etc/nginx/sites-available/spot-demo
   sudo ln -sf /etc/nginx/sites-available/spot-demo /etc/nginx/sites-enabled/spot-demo
   sudo nginx -t && sudo systemctl reload nginx
   ```

   [`nginx/spot-demo.conf`](nginx/spot-demo.conf) is `spot.conf` with the demo's name and port.
   It comes with the release step 3 started, so run that first.

6. If the demo's database held an earlier demo, such as one made from another season's files,
   open the demo's `/admin/settings`, follow its link to sign in with the demo's admin password,
   and press **Reset the demo**. The page says `demo_event was generated again.` Its event is
   then made again from `config/demo/`: its teams are numbered 99001 to 99038.
7. Check it as in step 7 above, with the demo's admin password:
   `npm run deploy:check -- https://demo.example.org`. Then, on a phone, follow a visitor's path:
   open the demo, sign in with the join code it shows, scout a match, submit it, and find it on
   the analysis page.

To take the demo off:

```sh
pm2 delete spot-demo && pm2 save
rm /srv/spot/shared/spot-demo.env # otherwise the next update starts it again
sudo rm /etc/nginx/sites-enabled/spot-demo && sudo nginx -t && sudo systemctl reload nginx
sudo certbot delete --cert-name demo.example.org
```

Its database stays in Atlas until you drop it there. On an instance of its own, the demo is that
instance's only SPOT: follow steps 1 to 7, with `SPOT_DEMO=true`, the demo's database and no TBA
key in `spot.env`.

## Why pm2's settings are what they are

[`ecosystem.config.cjs`](ecosystem.config.cjs), and `tests/unit/deploy.test.ts` keeps these from
changing by mistake:

- **One process, in fork mode.** The registry of scouters and their robots lives in that process's
  memory (AR-21). pm2's cluster mode, or a second instance, would split it. The demo is a second
  SPOT, not a second copy of this one: it has its own registry, database and port.
- **`NEXT_MANUAL_SIG_HANDLE=true`** and **`kill_timeout` of 10 s.** pm2 stops a process with SIGINT,
  then kills it after `kill_timeout` (1.6 s unless set). Next's own handler waits for every open
  connection to close, and a scouter's stream never closes on its own, so pm2 would kill SPOT
  before it saved anything. With this setting, SPOT handles the signal itself: it closes the
  streams, saves the registry within 8 s, and exits.
- **`--env-file`.** Node reads the secrets from `/srv/spot/shared/spot.env` before SPOT starts.
- **`filter_env`.** pm2 passes on the environment of the terminal that starts SPOT, and Node lets
  that win over `--env-file`. A terminal where `read -rs` exported `SPOT_ADMIN_PASSWORD` or
  `MONGODB_URI`, for `deploy:check`, a backup or a restore, would otherwise give SPOT those values
  when `update.sh` runs: the demo's password, or a scratch database. So `MONGODB_URI` and every
  `SPOT_` and `TBA_` variable come from the secrets file only.
- **`--hostname 127.0.0.1`.** SPOT answers only nginx, never the internet directly.
