# Periods: phases, segments and kinds

Scouts often want a number for one part of the match: coral scored in auto, defense played in
teleop. This chapter explains how SPOT knows when each action happened, and how the analysis
counts one period at a time.

**Most games need only phases**, like 2025. Segments and kinds exist for a game like 2026,
where teleop was split into shifts. Read the first two sections; read the rest when a game
needs it.

If you configured SPOT v5, where the period was part of the button's id, read
[If you configured v5](#if-you-configured-v5) first.

## Every action knows its period

When a scouter presses an action button, SPOT records the button's id, the time remaining, and
the **phase** the clock was in. In 2025 a press of `teleopl4` with 87 seconds left is recorded
as "`teleopl4`, 87,000 ms remaining, phase `teleop`". A press before the match starts, such as
Preload Coral, has no phase; the analysis calls that period `preMatch`.

So there are two ways to tell auto from teleop:

1. **Separate buttons**, as in 2025: `autol4` on the auto screen, `teleopl4` on the teleop
   screen. Counting each button is enough.
2. **One button** on both screens, `l4`, and the analysis counts it **by phase**.

Both work. Separate buttons are easiest to read in the configuration; one button means fewer
buttons and lets you add an endgame phase later without renaming anything.

## Analyzing one phase at a time

Two options of the analysis pipeline use the period ([The analysis pipeline](analysis-pipeline.md)
explains entries).

**Grouping** splits `countActions` by period with `"by"`. This entry counts every button, once
per phase:

```json
{
  "type": "tmp",
  "name": "countActions",
  "outputPath": "phaseCounts",
  "options": { "all": true, "by": "phase" }
}
```

It writes `phaseCounts.auto.l4`, `phaseCounts.teleop.l4`, and also `phaseCounts.preMatch.…` for
presses before the match, with every button starting at 0 in every phase. So a phase where the
robot did nothing reads 0, like any other, rather than having no count at all, and a team's
average includes that match.

**Filters** limit an entry to some periods. Any transformer that picks actions by button id
takes them:

| Filter       | Keeps actions recorded in…                                                       |
| ------------ | -------------------------------------------------------------------------------- |
| `"phases"`   | these phases, such as `["teleop"]`. `"preMatch"` means before the match started. |
| `"segments"` | these segments, such as `["shift"]` (2026).                                      |
| `"kinds"`    | these kinds, such as `["active"]` (2026).                                        |

In a game with one `l1`, `l2` and `l3` button for both phases, this entry counts only the
teleop presses:

```json
{
  "type": "tmp",
  "name": "countActions",
  "outputPath": "teleopCounts",
  "options": { "ids": ["l1", "l2", "l3"], "phases": ["teleop"] }
}
```

2026 had one Stop Shooting button for the whole match. This entry counts it whenever the
alliance's hub was active: in auto, the transition, the active shifts and endgame
([Kinds](#kinds) explains why those):

```json
{
  "type": "tmp",
  "name": "countActions",
  "outputPath": "activeShooting",
  "options": { "ids": ["StopShooting"], "kinds": ["active"] }
}
```

An action must pass every filter you give. Inside one filter, any listed value passes: `"phases":
["auto", "teleop"]` keeps both.

Filters on cycles work a little differently: a cycle is one pickup and the score after it, so a
filter keeps a cycle that **starts or ends** in the period. A piece picked up in auto and scored
in teleop counts for both. See [Cycles](analysis-pipeline.md#cycles).

## Segments

A **segment** is a smaller period inside a phase. This was 2026's match as the field clock ran.
Teleop had two segments: a 10-second transition, then four 25-second shifts, in each of which
the scouted robot's alliance had an active or an inactive hub. The last column is each period's name when the analysis
counts by segment ([below](#grouping-in-a-game-with-segments)):

| Time remaining   | Phase   | Segment    | The hub                      | Counted as               |
| ---------------- | ------- | ---------- | ---------------------------- | ------------------------ |
| before the start |         |            |                              | `preMatch`               |
| 160 to 140 s     | auto    |            | active                       | `auto`                   |
| 140 to 130 s     | teleop  | transition | active                       | `transition`             |
| 130 to 105 s     | teleop  | shift 1    | the kind the scouter selects | `active1` or `inactive1` |
| 105 to 80 s      | teleop  | shift 2    | the other kind               | `active2` or `inactive2` |
| 80 to 55 s       | teleop  | shift 3    | the first kind again         | `active3` or `inactive3` |
| 55 to 30 s       | teleop  | shift 4    | the other kind               | `active4` or `inactive4` |
| 30 to 0 s        | endgame |            | active                       | `endgame`                |

A shift recorded before the scouter selected a kind is counted as `shift1` to `shift4`.

In the configuration, the transition and the shifts are teleop's two segments, and the shifts are
one segment that repeats four times:

```json
    {
      "id": "teleop",
      "label": "Teleop",
      "startMs": 140000,
      "layer": "layer-7",
      "prefix": "teleop",
      "segments": [
        {
          "id": "transition",
          "label": "Teleop Transition",
          "startMs": 140000,
          "prefix": "teleopTransition",
          "kind": "active"
        },
        {
          "id": "shift",
          "label": "Shift",
          "startMs": 130000,
          "layer": "layer-2",
          "repeat": { "intervalMs": 25000, "count": 4 },
          "kinds": [ ... ],
          "alternate": true
        }
      ]
    },
```

A segment has an `"id"`, a `"label"`, a `"startMs"` (time remaining, like a phase, and inside its
phase) and optionally a `"layer"` to show when it begins. `"repeat"` makes it happen several times
in a row: here 4 shifts of 25,000 ms each. The clock numbers them 1 to 4: shift 1 runs from
130 to 105 seconds remaining, shift 2 from 105 to 80, and so on.

An action recorded in a segment knows its segment and, for a repeating segment, its number.

## Kinds

In 2026 each shift was either **active** (your hub scored) or **inactive**, and which one came
first depended on the match. The scouter told SPOT by pressing a toggle button. Those choices
are the segment's **kinds**:

```json
          "kinds": [
            { "id": "active", "label": "Active", "prefix": "activeShift", "toggleButton": "teleopActive" },
            { "id": "inactive", "label": "Inactive", "prefix": "inactiveShift", "toggleButton": "teleopInactive" }
          ],
          "alternate": true
```

- `"toggleButton"` is the button that selects the kind; give it `"type": "none"`.
- `"alternate": true` means the kinds take turns: the scouter selects a kind once, and at each
  new shift SPOT switches to the next kind by itself (active, inactive, active, inactive). If
  the scouter presses a toggle again, that kind holds from then on.

Each action in a shift records the kind selected when it was pressed.

### Fixed kinds

In 2026 the hub was active for **both** alliances in auto, during the transition and in endgame.
The configuration says so with `"kind": "active"` on the auto phase, the transition segment and
the endgame phase. Then `"kinds": ["active"]` means "whenever our hub was active", in one filter.

A fixed kind is a game rule for the analysis. Nothing is recorded differently, so if a fixed
kind is wrong you fix the configuration and the analysis of every match is right again. It must
be one of the kinds a segment declares, and a segment that has its own kinds can't also have a
fixed kind; `config:check` reports both mistakes.

### Grouping in a game with segments

| `"by"`      | One group per…                                                                                    | 2026 groups                                                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"phase"`   | phase                                                                                             | `preMatch`, `auto`, `teleop`, `endgame`                                                                                                             |
| `"segment"` | most specific period: the kind and shift number, or the segment, or the phase outside any segment | `preMatch`, `auto`, `teleop`, `transition`, `active1` … `active4`, `inactive1` … `inactive4`, `shift1` … `shift4` (no kind selected yet), `endgame` |
| `"kind"`    | kind, with fixed kinds counted in; the phase where no kind applies                                | `preMatch`, `active`, `inactive`, `teleop` (a shift before any kind was selected)                                                                   |

The 2026 configuration counts by segment, so its paths look like `counts.active1.StopShooting`:
the number of `StopShooting` presses in shift 1, if shift 1 was active. A shift number is always
the clock's: `active3` is the third 25-second shift, whichever kind came first.

## Prefixes

Every phase, segment and kind has a `"prefix"`. For a new game, leave every prefix `""`.

The 2026 configuration has prefixes because the version of SPOT that recorded 2026's matches
put the period in front of the button id (`activeShift1StopShooting`). The prefixes let SPOT
read that old data. Analysis never uses them.

## If you configured v5

v5 put the period in the button's id. A press of Stop Shooting was recorded as
`autoStopShooting` in auto, `activeShift1StopShooting` in the first active shift, and so on, and
the analysis counted each of those ids. v6 records `StopShooting` and stores the period beside
it. So:

- **To count one period, filter or group** instead of listing ids. `"ids": ["StopShooting"]`
  with `"kinds": ["active"]` replaces a list of every active id, and `"by": "segment"` counts
  each period on its own ([Analyzing one phase at a time](#analyzing-one-phase-at-a-time)).
- **Shift numbers follow the field clock.** v5 numbered each kind's shifts in the order the
  scouter recorded them, so v5's `activeShift2`, the second active shift, was the field's
  shift 3 or shift 4. v6's `active3` is always the field's third shift, when it was active.
- **Every button starts at 0 in every period.** v5 started only the ids its catalog layer
  listed, so some periods had no count at all.
- **The hidden catalog layer is gone.** v5's 2026 file had a layer no scouter saw, listing every
  combined id so the analysis would count each from 0. It was kept by hand, and the real data
  outgrew it. v6 works out the ids from the buttons and the periods. An id that recorded data
  holds but no button records goes in `"extraActionIds"`
  ([Match scouting](match-scouting.md#extra-action-ids)).

The prefixes above are how v6 still reads data that v5 recorded with those ids.
