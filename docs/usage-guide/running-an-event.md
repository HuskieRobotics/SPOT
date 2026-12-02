# Running an event

A scouting admin runs SPOT during an event: makes the event, sends scouters into each match,
watches who is connected, and fixes records that went wrong. You need the admin password, and a
laptop or tablet with SPOT's admin page open. A phone works too, but the pages are easier to
read on a bigger screen.

## Signing in

Open SPOT's address with `/admin` after it, such as `https://<SPOT's address>/admin`, or choose
**Admin** in a phone's menu. Type the **Admin password** and press **Sign in**. The password is
the one whoever set up the server chose; ask a mentor.

The admin page links to every other admin page: **Analysis**, **Match schedule**,
**Edit data**, **QR scanner** and **Settings**. **Sign out** at the top right signs this browser
out; do it on a computer that isn't yours.

![The admin page: the event with its join code, and the match with its schedule](images/admin-page.png)

## The event

Every record belongs to an event, and one event is active: the one phones scout. The **Event**
panel shows the active event's code, such as `2026mnwi_official`.

_Making an event._ Open **New event**, type the event's **TBA event key** (the end of its
address on The Blue Alliance, such as `2026mnwi`) and a **Label** (`official` unless you need
another), then press **Create and make active**. SPOT reads the event's teams and schedule from
TBA. Make the event a day or more before, so you can check it.

_The join code._ The panel shows the active event's join code in large letters and as a QR
code. Put this page on a screen the scouters can see: they scan the QR code or type the code
once on each phone.

- **Make a new join code** if the code reached someone who shouldn't scout. SPOT asks first.
  Phones that entered the old code keep their matches, but must enter the new code before they
  can sign in or send.

_Changing the active event._ Choose it under **Choose an event** and press **Make active**.
SPOT asks first, because every signed-in scouter is signed out and signs in again to the new
event. You can look at any event's data on the analysis and edit pages without making it
active.

## The schedule

SPOT gives scouters robots from the event's schedule, which it reads from TBA. Playoff matches
appear as TBA adds them.

When TBA doesn't have the schedule (an event it doesn't cover, or a server that can't reach
it), type it on the **Match schedule** page:

1. Under **Qualification matches**, type how many matches there are, and press **Set**.
2. Type the six teams of each match, red then blue (`3061`, or `3061B` for a team's second
   robot). A box can stay empty while you type the rest.
3. Press **Save**. SPOT checks the schedule first and names any match with a team twice or a
   number that isn't a team.

**Playoff matches** work the same way. Typed qualifications replace TBA's qualifications, and
typed playoffs replace TBA's playoffs. To go back to TBA's, set the count to 0 and save. **Lock**
keeps a row from being changed by mistake; **Unlock** lets you change it again. The page also
says where scouters are assigned from now, and **Read TBA's schedule now** reads TBA again.

## Running the matches

The **Match** panel shows the current match and its six teams.

_Choosing the match._ **First match** starts the event; after that, **Next match**,
**Previous match** and **No match**. Or press **Choose** beside any match in the **Schedule**.
As soon as a match is chosen, SPOT gives each waiting scouter one of its robots, and each phone
says which. Choose the next match as soon as the one on the field ends, so scouters know their
robots while the field is reset.

_Starting the match._ **Start match** sends every connected scouter waiting on the current
match into the scouting screen. Press it as the match starts on the field. Without it, a match
starts by itself:

- when the number of scouters in **Quorum** are waiting. Set it to the number of scouters
  you have for each match: 6 if every robot has a scouter.
- with **Start on first scouter** ticked, as soon as one scouter starts their match. Everyone
  else waiting is sent in at once.

_Field orientation._ **Normal** or **Flipped**. Flipped turns the field map around and swaps
the alliance buttons' places. Choose the one where SPOT matches the field as scouters see it from
their seats. Every phone follows the change at once.

## The scouters

![A scouter's card: name, student ID, team and match, status, and Release robot](images/admin-scouters.png)

The **Scouters** panel has a card for each signed-in scouter, in the order they signed in. Each
card shows the scouter's name and student ID, their robot and match, and whether their phone is
connected. The status says where they are:

| Status                           | Means                                                                  |
| -------------------------------- | ---------------------------------------------------------------------- |
| **Waiting for a robot**          | Signed in, with no robot in this match. They get one when one is free. |
| **Assigned**                     | Given a robot; their phone hasn't said they saw it yet.                |
| **Ready, waiting for the start** | They pressed **OK**, and wait for the match to start.                  |
| **Sent in**                      | The match started for them.                                            |
| **Scouting**                     | They pressed the clock button.                                         |
| **Finished**                     | They submitted the match.                                              |

_A scouter who lost their connection while holding a robot_ gets a red border and a note to
release the robot if they are not coming back. A short drop is normal; give them a moment.

- **Release robot** gives their robot to someone else: **The next scouter waiting**, or a
  connected scouter with no robot whom you choose. Then press **Release**.
  Before the match starts, the phone that had it is told. After the start, what it recorded is
  kept.
- **Sign out** signs out a connected scouter: their phone goes back to the sign-in page.
  **Remove** removes a disconnected one. Both ask first, and the scouter can sign in again.

_The roster_ (under the scouters) lists everyone who can sign in. Open it, search with
**Find a scouter**, and press **Correct name** to fix a name typed wrong at sign-in. The records
keep the student ID, so nothing else changes.

## Fixing records: the edit page

![The edit page: the filters, the robots not scouted, a record opened to its actions, and Merge scouters](images/edit-data.png)

**Edit data** lists every record of an event, newest first. Choose another event under
**Event**, and narrow the list by **Scouter** (part of a name or student ID), **Match** and
**Team**.

**Not scouted** lists each robot the schedule puts in a match that has no record, up to the
current match. Check it between matches: a robot listed there was missed, or scouted under the
wrong match or team.

Each record shows its match, team, alliance, scouter and the time it was submitted. Open its
actions (such as "3 actions") to see every press in order and a count of each. A record may also
say:

- **Covers part of the match**: the scouter left or was released partway through.
- **Replaced by another record for this robot**: the robot was scouted twice in that match.
  Analysis uses one record per robot per match: the one submitted last, except that a scouter
  whose robot was released loses to the scouter who held it at the end.
- **Corrected by an admin**, with what it was scouted as.
- **Flagged by an admin** or **Flagged automatically**, with the reason.

What you can do with a record:

- **Flag** marks it for review, with a reason you type, then **Flag for review**. Analysis keeps
  using it, and says on the team's page how many of its matches are flagged. Anyone can read the
  reason, so don't name a scouter. **Clear flag** removes it.
- **Correct match or team** moves a record to the match and team the scouter really watched,
  chosen from the schedule, with **Move record**. Use it when a scouter watched the wrong robot
  or typed the wrong match.
- **Delete** removes it, after asking. A phone that still has it can't send it again.
- **Use this record** makes a replaced record the one analysis uses, instead of the other.

**Merge scouters** (at the bottom) is for someone added twice, under two student IDs. Choose
the one to **Keep**, the one to **Merge into it**, and press **Merge**. It can't be undone, so
check the names first. To fix a misspelled name, use the roster on the admin page instead.

_Positions recorded wrongly._ If one scouter's phone put every field-map tap in the wrong
place, a mentor with the server's database address can remove that scouter's positions at an
event, keeping everything else: `npm run positions:clear -- --event <code> --scouter <id>`. It
shows what it would change; add `--write` to change it.

## The QR scanner

When a phone can't send a match, it shows the match as a QR code. The **QR scanner** page reads
it and sends it to the server.

1. Press **Start camera**, and hold the phone's QR code in front of it. With more than one
   camera, choose one under **Camera**. Or press **Scan a photo** to read a picture of the code:
   for a laptop with no camera, or a page whose camera is blocked.
2. The page shows the **Scanned record**: the match, team and event, when it was **Submitted**,
   whether it **Covers** the whole match, and its **Actions**.
3. Press **Send**, or **Discard** to drop it.

The page says whether the record was stored, was already on the server (the phone sent it
first), or was refused, and why. A code scanned twice is stored once.

- **Undo last scan** takes back the last record you sent, after asking.
- With no connection, the scanner keeps what it reads and sends it when the connection returns.
  **Not sent** lists what is waiting, with **Send now**. Open the page once with a connection
  before the event, so it can read codes offline.
- The camera needs the page to be opened with `https://`. Without it, use **Scan a photo**.

## Settings

The **Settings** page shows what the server has, and changes nothing:

- **Secrets**: whether the database address, the admin password and the TBA key are set (never
  their values).
- **Connections**: whether the **Database** and **The Blue Alliance** answer.
- **Seasons**: what `npm run config:check` finds in the season's configuration. **Check again**
  checks it now.
- **Version**: which SPOT the server runs.

_Backup._ **Download a backup** saves everything in SPOT's database in one file: every event,
record, schedule, scouter and setting. At an event, download one at the end of each day and keep
it on a laptop. It holds scouters' names, so never put it in a shared folder or in the
repository. To restore one, see "Backups" in the [deployment recipes](../../deploy/README.md).
