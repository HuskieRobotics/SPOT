# 06 — Real-Time Coordination (ScoutingSync)

Socket.IO connects every scouting client to the server. The server keeps an in-memory
registry of scouters and the currently selected match, assigns robots, tells clients when to
enter a match, and receives TMPs.

## Scouter statuses

| Value | Name                  | Meaning                                                        |
| ----- | --------------------- | -------------------------------------------------------------- |
| 0     | NEW                   | Connected, has not signed in (no state sent beyond connection) |
| 1     | WAITING               | Signed in, on the waiting page (or offline-form flow)          |
| 2     | SCOUTING              | Pressed Start Match                                            |
| 3     | COMPLETE              | Submitted successfully (client reloads immediately after)      |
| 4     | DISCONNECTED_BY_ADMIN | Kicked by admin                                                |

## Server events (received from client)

- **RT-1 `updateState(stateUpdate, ack)`** — merge into `scouter.state`; run `assignScouters()`;
  call `ack()`.
- **RT-2 `teamMatchPerformances(tmps[], ack)`** — `TeamMatchPerformance.create(tmps)`;
  `ack(true)`. No validation, no auth, not gated by DEMO.
- **RT-3 `syncData(clientMatchIds[], reply)`** — if not DEMO: load all server TMP `matchId`s;
  reply with the subset of client ids that are absent on the server, also excluding ids whose
  `<match>-<robot>-qrcode-<rand>` twin exists. If DEMO: reply `[]` (never request uploads).
- **RT-4 `disconnect`** — mark `connected = false`, run `assignScouters()`; 60 s later remove the
  scouter from the registry if still disconnected.

## Server events (emitted to client)

- **RT-5 `updateState(stateUpdate)`** — partial state pushed by the server (assignment:
  `{ matchNumber, robotNumber }`; admin force: `{ status: SCOUTING }`).
- **RT-6 `enterMatch`** — instructs a waiting client to open the match-scouting page.
- **RT-7 `syncRequest`** — ask the client to run its sync routine (used by `Scouter.sync()`,
  currently not triggered by any route).
- **RT-8 `adminDisconnect`** — followed by a forced socket disconnect.

## Assignment algorithm (`assignScouters`, runs on every state update and disconnect)

- **RT-9** Build the set of robots in the current match (red then blue).
- **RT-10** Remove any robot that a _connected_ scouter with status SCOUTING is already on.
- **RT-11** For each _connected_ WAITING scouter (in registry order): if the pool is empty,
  refill it with all six robots (allowing duplicates only after every robot has a scouter);
  take the first robot from the pool and push `updateState({ matchNumber, robotNumber })`
  to that scouter.
- **RT-12** Start rule (non-demo): let W = connected WAITING scouters whose `matchNumber`
  equals the current match. If any scouter (connected or not) is SCOUTING the current match,
  emit `enterMatch` to all of W. Else if `|W| >= 6`, emit `enterMatch` to all of W.
- **RT-13** Start rule (demo): emit `enterMatch` to every W immediately. **v6 (#374):** on a demo,
  SPOT does what an admin would after every change: it lets in everyone waiting with a robot in
  the current match, and moves to the next match once the current one is over (document 01).
- **RT-12a** **[decided 2026-09-17, ADR 0006]** The rewrite offers exactly three start rules:
  - **Admin force-start**, always available, and scoped to the scouters assigned to the current
    match rather than broadcast to everyone connected as in RT-15.
  - **Quorum start**, configurable, counting only connected WAITING scouters on the current
    match. Default six, which reproduces today's behavior; a team with fewer scouters can lower
    it instead of relying on force-start every match.
  - **Start on first scouter**, the RT-12 behavior where one person pressing Start pulls in
    everyone waiting. Configurable and **off by default**: it is the behavior reported in
    issue 34, and F-22 shows a stale entry can trigger it.

  A disconnected scouter never counts toward the quorum and never triggers a start.

- **RT-14** Robot numbers from TBA are strings; from FMS are numbers; the client compares with
  `==`. Assignment uses `Set` insertion order, which follows the schedule order red 1-3 then
  blue 1-3.
- **NOTE** Re-assignment on every update means a WAITING scouter's robot can change until they
  press Start; the client shows the assignment modal only when the (robot, match) pair changes
  after `enterMatch`.
- **RT-14a** **[A-29]** The same robot must never be scouted by two scouters at the same
  time (today the pool refills and allows duplicates once all six robots are taken; the
  rewrite must not). Re-scouting a match later is required, and the newer TMP replaces the
  earlier one for that robot/match in analysis.
  **[decided 2026-11-20, #314]** The server applies the replacement when a record arrives: the
  earlier record for that team and match is marked `superseded` (DV-7), and analysis never sees
  a superseded record (document 09 TR-5). "Newer" means the later `submittedAt`, the time the
  scouter submitted, not when the server received it, so a device that syncs late cannot
  replace a re-scout made after it. The exception is two records from a release and a
  replacement, which RT-35 decides by who held the assignment. An admin can promote a
  superseded record (RT-35). Built in Phase 2; its test is named after RT-14a.
- **RT-14b** **[A-28, BL-34]** Admin duties are shared by 2–3 students, so multiple concurrent
  admin sessions must work (BL-33). Whether auto-start on six waiting scouters or
  admin-only force-start is better is undecided; make the start rule configurable.
- **RT-14c** **[A-50]** A 2–3 s notification delay is acceptable, so short polling is a
  valid transport for this protocol (document 15).

## Scouter identity, sessions and reconnection (decided 2026-09-17, ADR 0006)

Dropping and reconnecting is the single most common failure at an event, and v5 handles it
badly (F-20 to F-23). These requirements replace the connection-keyed registry.

- **RT-24** The registry MUST be keyed by **scouter identity** (the student ID of SEC-6), not
  by socket or connection time. A reconnecting scouter resumes their existing entry. One person
  MUST NEVER occupy two rows in the admin view.
- **RT-25** A scouter's assignment MUST be retained while they are disconnected. Their robot is
  not returned to the pool and MUST NOT be offered to anyone else, so the never-two-scouters
  rule (RT-14a) holds across a disconnect and the scouter returns to the robot they were on.
  An admin MAY release an assignment explicitly when someone is not coming back.
- **RT-26** Session state MUST survive a page reload and a device restart, not just a socket
  blip. The client persists enough to resume: identity, match, robot and status. Today only the
  name is persisted (F-23).
- **RT-27** On reconnect a scouter returns to the status they left: SCOUTING resumes the same
  match and robot; WAITING returns to waiting. Reconnection MUST NOT re-prompt the assignment
  modal for an assignment the scouter already accepted.
- **RT-28** Buffered performances MUST survive the round trip. Reconnection triggers the
  existing sync exchange (RT-20), and nothing in the buffer is dropped because the socket
  changed.
- **RT-29** A disconnected scouter MUST remain visible to admins, marked as disconnected,
  rather than disappearing after a timeout. Entries persist for the event; an admin can remove
  one. This replaces the 60 s pruning of RT-4, which exists only because entries are keyed by
  connection.
- **RT-30** Every rule that counts or filters scouters MUST state whether it includes
  disconnected ones. Quorum and start triggers count connected scouters only (F-22); robot
  retention (RT-25) and the admin view (RT-29) deliberately include the disconnected.
- **RT-31** **[decided 2026-09-17]** An admin MUST be able to **release** an assigned scouter's
  robot and have someone else take it. This is the dead-phone case: the scouter is not coming
  back and their robot would otherwise go unscouted, because assignments are retained (RT-25).
  Release is always explicit. The system MUST NOT reclaim an assignment on its own, since a
  scouter on a flaky connection has to keep their place.
- **RT-32** On release the robot re-enters the pool and is assigned by the normal algorithm, or
  the admin names the replacement. The admin view MUST make an assignment held by a
  disconnected scouter obvious, because that is the cue to release it (RT-29).
- **RT-33** A released scouter who reconnects MUST NOT resume the released assignment. They
  return to WAITING and are assigned like anyone else. This is what keeps RT-14a true across a
  replacement: the robot has exactly one holder at any moment.
- **RT-34** Release after the match has started is allowed, but the replacement joins late and
  their performance covers only the remainder of the match. It MUST be marked as partial so
  analysis and the edit page can tell (flag metadata, BL-208), rather than silently appearing
  to be a full scouting record.
- **RT-35** **[decided 2026-09-17]** If both the released scouter and their replacement submit
  for the same robot and match, the record from whoever **held the assignment at the end of the
  match** wins. The other is retained and marked superseded, and an admin can promote it. The
  winner MUST NOT be chosen by submission time: today `removeDuplicates` keeps the latest
  timestamp, so an abandoned device that syncs hours later would overwrite a complete record
  with a partial one. Deliberate re-scouting is unaffected and still replaces the earlier
  record (RT-14a).
- **RT-36** **[decided 2026-09-17]** A performance produced by a replacement MUST be flagged
  automatically for review, using the flag metadata of BL-208 with a machine source and a
  reason naming the replacement. Coverage is in doubt, so a human decides whether to re-scout
  it from video. This applies when the replacement happened **mid-match** (RT-34, partial
  coverage) and when **two records** exist for the robot and match (RT-35). A release before
  the match starts that produces a single, complete record is not flagged: that is a clean
  substitution, not a coverage problem.

## v6: the registry (`src/sessions/registry.ts`, #353)

v6 implements the rules above as a pure state machine: `apply(state, event)` returns the next
state and the effects to carry out (messages to devices, and documents to save behind the
registry, document 21 DV-15 and DV-16). The transport (#354) holds the one state per process.
Tests: `tests/unit/registry.test.ts`, named after these requirements, including random sequences
of sign-ins, drops, releases and match changes that check RT-14a and RT-33 after every event.
Decided 2026-11-24, where the requirements above left a choice:

- **An assignment holds steady** (replaces the NOTE above). A waiting scouter keeps their robot
  until the match changes or an admin releases it; later sign-ins move no one. v5 re-assigned on
  every update, so a robot could change under a scouter who had already seen it.
- **Who gets which robot** (RT-9, RT-11, RT-14; written down by the Phase 2 audit, #364). Free
  robots go to connected waiting scouters in the order they signed in, red 1 to 3 then blue 1
  to 3, skipping a robot a scouter was released from in this match (RT-33). A scouter who signs
  in or reconnects while a match is current, and holds no robot in it, is given a free one at
  once, and waits for a start like any latecomer. So a robot released with no one waiting goes to
  whoever signs in next.
- **The quorum fires once per match**, when no one has been sent in yet. Afterwards a latecomer
  waits for an admin start, or for start on first scouter if it is on, so a quorum never turns
  into issue 34's behavior. Set the quorum to the number of scouters staffed per match, not
  lower, or the last to arrive become latecomers. It is not capped at the robots in the match:
  a match always has six, because a robot that is absent or disabled is still scouted, to
  record that it was a no-show or disabled (maintainer, 2026-11-24). An empty slot exists only
  while an admin is still typing a manual schedule.
- **Start on first scouter** means a scouter on the current match pressing Start Match sends in
  everyone waiting on it, latecomers included, while that scouter is connected (F-22).
- **Admin start is not standing**: it sends in the connected waiting scouters on the current
  match at that moment. Someone who connects later waits for the next start.
- **A finished scouter keeps their robot until the match changes**, so it is not handed to
  someone else after it was scouted. Someone still scouting when the admin moves to the next
  match finishes the old one, then is assigned in the new one when back on the waiting page.
- **Changing the match** takes the robot back from everyone assigned but not started, and tells
  them (BL-54).
- **A replacement joins at once when the match is under way** (someone on it has pressed Start
  Match): an admin chose the replacement, which is not issue 34. Its record covers only part of
  the match (RT-34), which the history records as `afterStart`.
- **A named replacement must be connected** and hold no robot in the current match.
- **An admin may hand a robot back** to the scouter released from it, by naming them. RT-33
  forbids resuming it on their own, not an admin's explicit choice.
- **Connected means a stream is open** (#356). Signing in counts as connected only if the device
  already has its stream open; otherwise the scouter is connected when it opens. A device that
  signs in and never opens its stream, because it lost its connection, takes no robot.
- **Disconnect and Remove are one action** for the registry: the entry goes, its robot returns to
  the pool, and the device, if connected, is signed out and must sign in again (doc 15,
  condition 3). The admin page (#357) labels them for the case at hand.
- **Signing out** frees the robot the same way.
- **The field orientation reaches devices on their streams** (#357): a `settings` message after
  `state` when a stream opens, and to every open stream when an admin changes it. It is not part
  of the registry, which never sends it.
- **Who held a robot at the end of a match** (RT-35) is the last holder whose holding was not
  ended by a release or a withdrawal. Going back to an earlier match continues its history.

## Admin-driven actions (HTTP, document 07)

- **RT-15 `GET /admin/api/enterMatch`** — for every scouter: if WAITING set status SCOUTING via
  `updateState`; then emit `enterMatch` to **every** scouter (including non-waiting).
- **RT-16 `POST /admin/api/setMatch`** — replace the current match object and run
  `assignScouters()`.
- **RT-17 `GET /admin/api/disconnectScouter/:scouterId`** — emit `adminDisconnect` then
  `socket.disconnect()` for every scouter with that `scouterId`.
- **RT-18 `GET /admin/api/scouters`** — registry snapshot (sockets removed).

## Client sync routine (`ScoutingSync.sync`)

- **RT-19** Returns `false` immediately in offline mode.
- **RT-20** Otherwise: read all TMPs from IndexedDB; emit `syncData` with their `matchId`s; on
  reply send `teamMatchPerformances` with the requested subset; on ack clear IndexedDB and
  resolve `true`. A 5 s timeout resolves `false` with an error popup.
- **RT-21** Sync runs on every connect, on `syncRequest`, and after each submission.

## Match data source at boot

- **RT-22** `getMatches(eventKey = config.TBA_EVENT_KEY)`: if no `TBA_API_KEY` return `[]`;
  GET TBA `/event/{key}/matches`; on failure, if FMS credentials exist GET
  `https://frc-api.firstinspires.org/v3.0/{year}/schedule/{code}?tournamentLevel=practice`
  with basic auth and format practice matches; else `[]`.
- **RT-23** Warns on startup if `TBA_API_KEY` is missing.
- **RT-23a** **[A-9, decided 2026-09-17]** The FIRST (FRC Events) API practice-match fallback
  is **dropped** in v6: it is not used, and it only ever covered practice matches. The
  automatic schedule source is The Blue Alliance, and the **manual schedule** is the fallback
  for an event with no TBA presence (D-4, kept for exactly this reason). Two sources, one
  automatic and one human, with nothing in between to keep working.
- **RT-23b** Robot ids therefore arrive from two places, TBA (`frc2338B`) and the manual
  schedule (typed by an admin), and both are normalized to a string team key on ingest (DM-1a),
  which keeps a "B" robot at an off-season event (BL-308). The v5 string-versus-number mismatch
  between TBA and the FIRST API disappears with the fallback.

## v6: submission and sync (`src/submissions/`, #360)

A device sends finished matches to `POST /api/scouter/performances`; the device side is in
document 05. Tests: `tests/unit/submission.test.ts` (T-5, T-6a) and the RT-35 case over HTTP in
`tests/unit/transport.test.ts`. Decided 2026-11-24:

- **One request, no question first** (replaces RT-20's `syncData` exchange). The device holds
  only what the server has not acknowledged, so asking which records it lacks would save
  nothing. Each record is answered `stored`, `duplicate` or `invalid`; the device forgets the
  first two. A reply lost on the way back costs one resend, answered `duplicate`.
- **By the event it was scouted at.** A request names the record's event and carries that event's
  join code (SEC-2), so a device that syncs after the admin moved to the next event still files
  its matches where they belong. No event id means the active event.
- **Each stored record's id comes back** with its result (#411), so the QR scanner can undo a scan.
- **Stored once per nonce** (DV-18), looked up across superseded records too, and across the
  records an admin deleted (DV-20, #410); a copy scanned from the QR code first makes the synced
  one a duplicate.
- **RT-14a, RT-35** When a record arrives, the robot's current records for that match are
  settled: the latest `submittedAt` wins, except that a scouter released from the robot loses to
  whoever held it at the end. Only current records are weighed, so an admin's promotion of a
  superseded record on the edit page (#410) stands until a record submitted after it arrives.
  When an admin deletes the record that counts, the same rules pick one of those left. When an
  admin moves a record to another robot (#414), it competes there as if it had just arrived, and
  the robot it left is settled as after a delete. The history comes from the
  registry for the active event, which the database may not have caught up with.
- **RT-34** Coverage is `partial` when the device ended the match early, or when the scouter took
  the robot after the match started.
- **RT-36** A replacement's record is flagged (`source: "machine"`) when they joined mid-match,
  or when the released scouter's record exists too, whichever arrives first. A flag already set
  is never overwritten, and neither is a flag an admin cleared (`flagged: false`, source
  `"human"`, #410). The flag is public, so the reason says "replacement" and names no one
  (SEC-8); the edit page shows who from the records' scouter ids.
- **The device's clock decides "latest"** (RT-14a): `submittedAt` is when the scouter pressed
  Submit, read from the device. A phone whose clock is far wrong could win or lose against a
  re-scout it should not. This is accepted (written down by the Phase 2 audit, #364): phones set
  their clocks from the network, and the other record is kept, for an admin to promote on the
  edit page (RT-35, #410).
- **One at a time.** Arrivals are handled in order in the process, like the registry's events,
  so two records for one robot are never settled at once.

## v6: the schedule (`src/schedule/`, #355)

- **RT-22a** **[decided 2026-11-24, maintainer]** A match is a level and a number within it,
  as the field shows it (document 21 DV-17): **Qual 1 to N**, and **Playoff 1 to 16**. A
  qualification keeps TBA's number, which analysis joins TBA's results on (DM-11). In FRC's
  double-elimination playoff TBA keys the bracket `sf1m1` to `sf13m1` and the finals `f1m1` to
  `f1m3`; they are playoffs 1 to 13 and 14 to 16, shown as "Playoff 5" and "Final 2". Any other
  playoff format (best-of-three rounds before 2023, an off-season event's own bracket) is
  numbered from 1 in TBA's order of level, set and match. v5 put playoffs after the
  qualifications by adding TBA's `match_number` to an offset per level, so all 13 bracket
  matches, each number 1 of its own set, shared one number. Neither real export scouted
  playoffs, so no data depended on v5's numbers. Tests: `tests/unit/schedule.test.ts`.
- The current match, and every assignment and holding, is a level and a number, so Qual 5 and
  Playoff 5 never meet in the registry.
- TBA's schedule is kept in the schedule document (DV-14). It is read again when an admin asks,
  or when the schedule page is shown and the copy is more than five minutes old, so playoff
  matches appear as TBA adds them. If TBA cannot be read, the last copy stays and the page says
  why: no `TBA_API_KEY` (RT-23, also logged once), a refused key, an unknown event, or no
  connection. Every request to TBA times out after 10 s (OF-7). `TBA_API_URL` points the server
  elsewhere; only the browser tests set it, to answer from the recorded 2026mnwi schedule (T-9,
  `tests/e2e/server.ts`).
- Team keys from TBA and from the typed schedule are normalized on the way in (RT-23b): `frc2338B`
  and a typed `2338b` are both `2338B`.
- When the schedule changes, the registry follows it (#354's runtime): if the current match's
  teams were corrected, only the robots that left it are taken back from scouters who have not
  started; if the current match left the schedule, there is no current match.

## Demo mode summary (across the system)

| Behavior                             | Non-demo                                           | Demo                                                          |
| ------------------------------------ | -------------------------------------------------- | ------------------------------------------------------------- |
| Waiting scouters enter match         | when 6 waiting or someone scouting, or admin force | immediately on assignment                                     |
| `syncData` reply                     | missing ids                                        | `[]` (nothing uploaded; client still clears its local buffer) |
| `teamMatchPerformances` create       | yes                                                | yes (unchanged)                                               |
| Admin/setup/edit auth                | required if code set                               | not required (`status: 2`)                                    |
| Delete TMP                           | allowed                                            | refused with message                                          |
| Landing/admin/analysis "DEMO" labels | hidden                                             | shown                                                         |
| `GET /admin/api/enterMatch`          | force-start                                        | emits `enterMatch` to waiting scouters, responds twice (bug)  |
