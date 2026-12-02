# Scouting a match

You watch one robot during a match, and press a button on your phone each time it does
something. SPOT tells you which robot. This chapter goes from putting SPOT on your phone to
sending a match when the stands have no signal.

## Before the event: put SPOT on your phone

Open the address the scouting team gives you, and add SPOT to your home screen. It then opens
like an app: the whole screen, no browser bars, and it opens even with no connection.

- _iPhone or iPad (Safari):_ tap the Share button (the square with an arrow), then _Add to
  Home Screen_.
- _Android (Chrome):_ SPOT asks **Install SPOT?** the first time. Tap **Install**. If you
  pressed **Not now**, use Chrome's menu (⋮), then _Add to Home screen_ or _Install app_.

Open SPOT from the home screen at least once with a connection before the event, so the phone
has everything it needs.

## Signing in

<img src="images/sign-in.png" alt="The sign-in page, asking for the join code" width="260">
<img src="images/find-your-name.png" alt="The list of scouters' names, with a search box" width="260">

1. _The join code._ At the event, an admin shows the code on the admin page, as six letters
   and digits and as a QR code. Type it under **Join code**, and tap **Continue**. Or scan the
   QR code with your phone's camera, which opens SPOT in the browser with the code filled in.
   On an iPhone, the SPOT on your home screen keeps its sign-in apart from Safari's, so type
   the code there. A phone asks for the code only once.
2. _Find your name._ Type part of your name in the box under **Find your name**, then tap your
   name.
3. _Not on the list?_ Tap **I'm not on the list**, type your **Student ID** and **Full name**,
   and tap **Sign in**. Next time, your name is on the list. If you misspelled it, an admin can
   correct it.

Signing in works with no connection too, from the list the phone read last time. SPOT says
**No connection: you are signed in on this device.** and gives you a robot once the connection
returns.

On the demo, the sign-in page shows the demo's join code, with **Use the demo's code**.

## Waiting for a match

<img src="images/waiting.png" alt="The waiting page: Qual 1, team 101, waiting for the match to start" width="260">

After you sign in, SPOT says **Waiting to be assigned…** until an admin chooses the next match.
Then a box says which robot is yours, such as "You have been assigned team 101 in Qual 1." Tap
**OK**. The page shows the match and the team, and **Waiting for the match to start…**.

The line at the top of every page shows:

- the menu button, ☰ (see [The menu](#the-menu));
- the connection: **Connected**, **Disconnected** (it was connected, and lost it), or
  **Not connected** (it hasn't connected since SPOT opened);
- your match and team, on your robot's alliance color.

Find your robot on the field by its number and bumper color before the match starts. If you
need to leave, sign out from the menu and tell the scouting team, so someone else can take
your place.

## Scouting the match

When the match starts, the scouting screen opens by itself. Hold the phone sideways. If you hold
it upright, SPOT asks you to **Turn your phone sideways**. The match clock keeps running while
you turn it, and nothing you pressed is lost.

![The scouting screen during autonomous: the clock, Undo, and the buttons for what the robot can do](images/scouting-screen.png)

The buttons are the season's: these are the 2026 game's. On every season's screen:

- _The clock button_ (in the middle at the top in 2026). Before the match, it says
  **Start Match**: press it the moment the match starts on the field. Some games first ask
  for something about the start, such as what the robot holds (**Preload Fuel** or
  **Preload None** in 2026). Then it counts down the match, with the period it is in, such as
  "156.00 | Auto".
- _The other buttons_ record what the robot does. Press one each time the robot does that
  thing, as it does it. Each press is kept with the time on the clock.
- _The last presses_ show at the top right, newest last, by the buttons' ids (such as
  `StartShooting`), so you can check what you pressed.
- **Undo** takes back the last press. Press it as many times as you need.
- _The screen changes_ as the match goes on: SPOT shows the buttons for autonomous, then for
  the rest of the match. Some buttons switch to another screen, and come back.
- _A faded button_ can't be pressed right now. A message in the middle of the screen says
  why, such as during an A-Stop in 2026.
- _A field map_ appears when a button asks where on the field it happened. Tap the spot
  where the robot is.

When the clock runs out, the clock button says **Match Complete**, then **Submit Match**. Watch
for anything the robot does at the end, then press **Submit Match**.

Everything you press is saved on the phone at once. If SPOT closes or the phone restarts, open
it again: the match is where you left it, with the clock where it would be.

## After the match

SPOT says **Sending…**, then **Match sent.**, and goes back to the waiting page for your next
robot.

### With no connection

<img src="images/qr-code.png" alt="The match's QR code, filling the screen, with Tap to dismiss" width="520">

If the match can't be sent, SPOT fills the screen with its QR code. Show it to an admin, who
scans it with the QR scanner page, or tap **Tap to dismiss**. Either way, the match stays on
your phone, and SPOT sends it by itself when the connection returns.

Until then, the waiting page and the sign-in page list it under **Not sent yet**, with the time
you submitted it, and why if the server refused it:

- **QR code** shows that match's code again.
- **Send now** tries to send every match on the list.

A match scanned by an admin and also sent from your phone is stored once.

### Scouting with no connection at all

If the phone has no connection, no one can assign you a robot. Once SPOT has tried to connect
and failed, the waiting page shows **Scout without an assignment**:

1. Choose **Qual** or **Playoff**, and type the **Match number**.
2. Type the **Team** you are watching (`3061`, or `3061B` for a team's second robot).
3. Under **Alliance**, SPOT fills in the robot's alliance from the schedule on the phone. If it
   can't, choose **Red** or **Blue** by the robot's bumpers.
4. Tap **Scout this match**, then scout it as usual. Submitting shows its QR code.

Before you press the clock button, **Leave this match** in the menu closes a match you typed.

## The menu

Tap the menu button, ☰, at the top left of any page.

| In the menu                     | What it does                                                                                                                                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dark mode** or **Light mode** | Changes the colors. The phone remembers it.                                                                                                                                                         |
| **2× speed, for a video…**      | During a match: runs the clock twice as fast, for scouting a match from a recording played at double speed. It asks first. **Back to normal speed** ends it. The times recorded stay in match time. |
| **Leave this match**            | Closes a match you typed, before you start it.                                                                                                                                                      |
| **Analysis**                    | Opens the analysis pages in a new tab ([Reading the data](reading-the-data.md)).                                                                                                                    |
| **Admin**                       | Opens the admin page in a new tab. It needs the admin password.                                                                                                                                     |
| **Give feedback**               | Opens SPOT's issues page on GitHub, to report a problem or ask for something.                                                                                                                       |
| **Reload**                      | Loads SPOT again. Nothing is lost: every press is saved.                                                                                                                                            |
| **Change join code**            | Asks for the join code again, when an admin has made a new one.                                                                                                                                     |
| **Sign out**                    | Signs you out. During a match, SPOT asks first (**Sign out during a match?**): what you recorded is kept, but the match ends. **Keep scouting** goes back to it.                                    |
| **Reset app data**              | Removes everything SPOT keeps on this phone. It asks first, and says how many matches not yet sent would be lost. Use it only when an admin asks you to.                                            |

## When something goes wrong

| What happens                                                                | What to do                                                                                                                                                    |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SPOT says the join code is wrong.                                           | Ask an admin for the code. If they made a new one, use **Change join code** in the menu.                                                                      |
| The top line says **Disconnected**.                                         | Keep scouting. The match is kept on the phone and sent when the connection returns. If an admin asks, show them the QR code.                                  |
| The screen doesn't turn when you hold the phone sideways.                   | The phone's rotation lock is on. On an iPhone, open Control Center and turn off Portrait Orientation Lock. On Android, turn on Auto-rotate in Quick Settings. |
| You pressed the wrong button.                                               | Press **Undo**.                                                                                                                                               |
| You watched the wrong robot, or typed the wrong match or team.              | Tell an admin, with the match and the team you really watched. They correct it on the edit page.                                                              |
| Your phone died.                                                            | Sign in on another phone, even with no connection. When it connects, it takes over from the first one.                                                        |
| You were sent back to **Waiting to be assigned…** before the match started. | An admin gave your robot to someone else, or the match changed. SPOT says which. Wait for your next robot.                                                    |
