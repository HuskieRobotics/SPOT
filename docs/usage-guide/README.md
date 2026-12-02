# SPOT Usage Guide

SPOT is how Team 3061 scouts FRC matches. During a match, every scouter watches one robot and
presses a button on their phone each time it does something. SPOT adds up what every scouter
recorded, so the drive team and the strategy team can see what each robot can do.

This guide is for the people at an event:

| You are…             | You…                                                                             | Read                                          |
| -------------------- | -------------------------------------------------------------------------------- | --------------------------------------------- |
| A scouter            | sign in on your phone, watch one robot per match, and press buttons as it plays. | [Scouting a match](scouting.md)               |
| A scouting admin     | create the event, send scouters into each match, and fix what went wrong.        | [Running an event](running-an-event.md)       |
| A reader of the data | look up teams, compare them, and build a pick list.                              | [Reading the data](reading-the-data.md)       |
| The scouting lead    | make sure all of the above happens, from the week before to the last match.      | [Event-day checklist](event-day-checklist.md) |

Setting SPOT up for a new game is a different job, in the
[Configuration Guide](../configuration-guide/README.md). Putting SPOT on a server is in the
[deployment recipes](../../deploy/README.md).

## Try it first

The public demo, [spotdemo.team3061.org](https://spotdemo.team3061.org), is a SPOT you can use
without breaking anything. Its teams and matches are made up. The sign-in page shows its join
code, so you can sign in, scout a pretend match, and see it on the analysis page a minute later.
Its admin pages are open to look at. A practice run there is the best way to learn SPOT before
an event.

## How to read this guide

- Words in **bold** are exactly what SPOT shows: a button, a heading or a message. Look for
  those words on the screen.
- The buttons on the scouting screen change every season. The pictures in this guide show the
  2026 game's.
- The pictures come from a test SPOT, with made-up scouters and teams, and real data from past
  events on the analysis pages.

## Words this guide uses

| Word       | Meaning                                                                                                                             |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| event      | One competition, such as a regional. SPOT keeps each event's matches and records apart. One event is _active_: the one scouted now. |
| join code  | Six letters and digits that let a phone sign in and send matches for the active event. An admin shows it at the event.              |
| roster     | The list of scouters' names that a phone shows at sign-in.                                                                          |
| assignment | The robot SPOT gives a scouter to watch in a match: "team 3061 in Qual 12".                                                         |
| record     | Everything one scouter recorded about one robot in one match.                                                                       |
| admin      | Someone who knows the admin password and runs the event from the admin page.                                                        |
| TBA        | [The Blue Alliance](https://www.thebluealliance.com), where SPOT reads each event's teams, schedule and results.                    |

## Chapters

1. [Scouting a match](scouting.md): for scouters, from installing SPOT to sending a match with
   no connection.
2. [Running an event](running-an-event.md): for scouting admins: the event, the matches, the
   scouters, and fixing records.
3. [Reading the data](reading-the-data.md): for everyone who uses what SPOT found.
4. [Event-day checklist](event-day-checklist.md): what to do the week before, each morning,
   between matches and at the end of each day.
