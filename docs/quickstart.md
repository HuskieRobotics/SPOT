# SPOT Quickstart

SPOT is a free, open-source scouting app for FRC, from Team 3061 Huskie Robotics. During a match,
each scouter watches one robot and presses a button on their phone each time it does something;
SPOT adds up what everyone recorded and shows what each team can do.

This page takes a team that has never used SPOT to its first scouted match on a server of its
own. It takes an hour or two, most of it setting up accounts. Each step links to the page that
explains it in full, so follow those links when you get there.

You need:

- someone, a mentor or a student, comfortable copying commands into a terminal. On Google Cloud
  the terminal is in the browser, so nothing is installed on your computer;
- a Google account, for Google Cloud and MongoDB Atlas, and a card for Google Cloud's billing
  (a season usually costs nothing; see step 4);
- phones for the scouters. Any phone with a web browser works; there is nothing to install from
  an app store.

## 1. Try it first

Open the public demo, [spotdemo.team3061.org](https://spotdemo.team3061.org), on a phone. Its
sign-in page shows the demo's join code: use it, add yourself with any name, and scout a pretend
match. Then open the analysis page and find the team you scouted. The admin pages are open to look
at. Everything on the demo is made up, and anything you add is cleared from time to time.

Ten minutes there show you what you are about to set up.

## 2. Get a database: MongoDB Atlas

SPOT keeps its data in MongoDB Atlas. The free cluster (M0) is enough for a team's season.

1. Sign up at [mongodb.com/atlas](https://www.mongodb.com/atlas) and create a free (M0) cluster.
2. **Database Access:** add a database user with the role **Atlas admin**, and a long password.
3. **Network Access:** on Google Cloud, add `0.0.0.0/0` (access from anywhere): Cloud Run has no
   fixed address, and the user's password protects the data. On EC2, add the server's address
   instead (its recipe says when).
4. The cluster's **Connect**, then **Drivers**: copy the connection string. Put the user's name
   and password where it has placeholders, and add `spot` after `mongodb.net/`, so it reads
   `mongodb+srv://user:password@cluster0.xxxxx.mongodb.net/spot?retryWrites=true...`.

The connection string holds the password, so keep it like one: never in a file in your copy of
SPOT, a chat or an email. The free cluster keeps no backups; SPOT makes its own (step 6).

## 3. Get the other two secrets

- **A TBA read API key**, so SPOT can read each event's teams, schedule and results from The Blue
  Alliance. Sign in at [thebluealliance.com](https://www.thebluealliance.com), open **Account**,
  and add a key under **Read API Keys**.
- **An admin password** you choose, at least 8 characters. Your scouting admins type it to run
  events.

## 4. Get a server

SPOT runs as one copy on a server that phones reach over HTTPS. Two recipes are supported; pick
one.

|                     | **Google Cloud Run** (recommended)                                            | **AWS EC2**                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Recipe              | [`deploy/gcp/`](../deploy/gcp/README.md)                                      | [`deploy/aws/`](../deploy/aws/README.md)                                                                                    |
| You need            | A Google Cloud project with billing                                           | An AWS account, and a domain name whose DNS you can change                                                                  |
| How                 | One script in Cloud Shell, in the browser. It asks for the three secrets      | Step by step on the server, over SSH                                                                                        |
| First time          | About half an hour                                                            | About an hour                                                                                                               |
| HTTPS               | Built in, at an address Google gives                                          | From Let's Encrypt, at your domain name                                                                                     |
| Cost                | Usually nothing: about five full event days a month fit in the free allowance | A t3.small instance, billed for every hour it runs, all year ([EC2 pricing](https://aws.amazon.com/ec2/pricing/on-demand/)) |
| Updates and backups | Run the script again; download a backup at the end of each event day          | One command to update, one to go back; a backup every 15 minutes                                                            |
| Who uses it         | Most teams                                                                    | Team 3061, and teams that already run servers                                                                               |

Follow the recipe to its end. It finishes by checking the server the way phones reach it, with
`npm run deploy:check -- https://<SPOT's address>`: SPOT and its database answer, and a phone's
connection stays open. Then open `https://<SPOT's address>/admin/settings`, sign in with the admin
password, and check that every secret is set and the database and The Blue Alliance answer.

## 5. The season's configuration

The buttons scouters press, the calculations, and the charts on the analysis pages all come from
three files in `config/`. SPOT ships with the current game's files, as Team 3061 scouts it, so you
can scout with them as they are.

To change them, or to write a new game's after kickoff, see the
[Configuration Guide](configuration-guide/README.md). Its first chapter,
[Your first change](configuration-guide/tutorial.md), adds a button in about 25 minutes, with
nothing but VS Code and Node. Your changes reach your server when you deploy again from your own
copy (a fork) of SPOT.

## 6. The first event

1. Open `https://<SPOT's address>/admin`, and sign in with the admin password.
2. Open **New event**, type the event's **TBA event key** (the end of its address on The Blue
   Alliance, such as `2026mnwi`) and the **Label** `official`, and press
   **Create and make active**. To practice before your first competition, make an event from a
   past one with the label `practice`: it has a real schedule to run matches from.
3. Show the admin page to the scouters. Each adds SPOT to their phone's home screen and signs in
   with the join code, then **I'm not on the list** the first time.
4. Press **First match**. Each scouter is given a robot. Press **Start match**, and they scout it.
5. Open the **Analysis** page: the teams they scouted are there.

That is a scouted match. From here, the [Usage Guide](usage-guide/README.md) covers everything
at an event, for scouters, admins and readers of the data, with an
[event-day checklist](usage-guide/event-day-checklist.md). The checklist ends each day with
**Download a backup** on the settings page.

## 7. For students who change SPOT

SPOT is TypeScript on Next.js and MongoDB, and runs on any computer with Node 24, with no Docker.
The main [README](../README.md#getting-started-developers) sets it up for development, and
[`CONTRIBUTING.md`](../.github/CONTRIBUTING.md) says how to send a change back. The requirements
behind every page are in the [specification](spec/README.md).

## When you are stuck

- **The deploy check or the settings page says the database doesn't answer.** Each recipe has a
  section for it: on Google Cloud, "When the database does not answer"; on EC2, the same name.
  It is usually Atlas's **Network Access** list.
- **Something else.** Open an issue on [SPOT's GitHub](https://github.com/HuskieRobotics/SPOT/issues):
  say what you did and what you saw. Leave out passwords and connection strings.
