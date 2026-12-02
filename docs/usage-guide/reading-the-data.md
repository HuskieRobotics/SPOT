# Reading the data

The analysis pages turn every scouter's records into numbers and charts for each team. The drive
team reads them before a match; the strategy team uses them to build a pick list. Anyone with
SPOT's address can read them, with no password. They never show who scouted what: no scouter's
name appears anywhere on them, or in the file they download.

Open them at SPOT's address with `/analysis` after it, from **Analysis** in a phone's menu, or
from the admin page.

![A team's page: the list of teams on the left, the team's charts and numbers on the right](images/team-view.png)

## Finding a team

**Event**, at the top right, chooses the event. The one being scouted now is first, marked
"scouting now". You can read any past event, each with its own season's charts.

The list on the left has every team with data at the event, by number and name. Type in the
box (**Team number or name**) to find one: a number, part of a name, or close to it. Choose a
team to open its page. On a phone, the list opens from **Teams**.

The address in the browser keeps the event and the team, so a link you copy opens the same page
for someone else.

## A team's page

The top says how many of the team's matches were scouted, and how many of them are flagged
for review or cover only part of the match (see [Flagged matches](#flagged-matches)).

Below are the season's charts and numbers. The Configuration Guide's
[Analysis modules](../configuration-guide/analysis-modules.md) chapter describes each kind; these
are the ones you see most:

- _Numbers with a rank_, such as "#6 Algae Accuracy: 92.31%": the team's value, and its rank
  among the event's teams with that value (#1 is the best).
- _Charts._ Point at a chart, or tap it, to see each value. Each chart has a table of the same
  values for a screen reader.
- **No Data** means no one recorded that value for the team: not the same as 0.

The values are averages over the team's matches, unless the label says otherwise, such as a
total or an accuracy.

## Comparing teams

The links above the list open views of the whole event. A season turns some of them off.

### Compare Team Scores

![Compare Team Scores: a bubble for each team, placed by two of its values](images/compare-team-scores.png)

A bubble for each team. Choose what places it **Across (x)** and **Up (y)**, and what sets its
**Bubble size**: any of the teams' averages, or their OPR from The Blue Alliance. The best
teams on both are at the top right. A team missing one of the values is left off, and listed
under the chart.

### Filter Teams

Pick what a team must have, and see which teams have it:

- **Value**: teams that have more than 0 of every value you pick, such as a climb.
- **Band**: teams with a value in the bands you pick, such as a rating of 3 or more, or an OPR
  over 100. The season's configuration sets the bands.

Each pick shows under **Filters**, with × to remove it. The page says how many teams match,
such as "12 of 48 teams match.", and lists them. Choose one to open its page.

### Simulate Match

Choose a match under **Match**, and its six teams fill the **Red alliance** and the
**Blue alliance**. Or choose the teams yourself, to try an alliance that hasn't played. Each
alliance shows the season's match charts for its teams, such as its chance of winning, from
each team's average total score and how much it varies.

### Auto Pick List

Every team with a total score, ranked by its average chance of beating each other team. It is
a starting point for a pick list, not the pick list: it knows only what the scouters recorded.

### Download CSV

Downloads every team's values as a spreadsheet file named for the event, one row per team and
one column per value, for Google Sheets or Excel. An empty cell means no data, as **No Data**
does on the pages.

## Flagged matches

An admin flags a record that looks wrong, such as a robot scouted under the wrong team or a
scouter who missed half the match (see [Fixing records](running-an-event.md#fixing-records-the-edit-page)).
A flagged record still counts. The team's page says how many of its matches are flagged
for review, so you know to look twice at its numbers, or to ask the scouting team.

## With no connection

The analysis pages keep the last copy of each event they opened. With no connection they show
it, and say **Offline, showing data from** and when. Open the events you need while you have a
connection.

On the device used to scan QR codes, the pages also include the matches it scanned and hasn't
sent yet, and say so.

## When something looks wrong

- _A team is missing from the list._ It has no records yet at this event.
- **TBA's results and OPRs are left out.** SPOT couldn't reach The Blue Alliance. The page says
  why, and shows the scouting data without TBA's.
- _The event's page lists problems with the analysis configuration._ Something in the
  season's configuration files is wrong; `npm run config:check` lists each problem with its
  line. The pages show everything else.
- _A number looks impossible._ Look at the team's matches on the edit page, or ask the
  scouting team which scouter to check with.
