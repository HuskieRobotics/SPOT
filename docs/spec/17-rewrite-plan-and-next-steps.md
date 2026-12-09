# 17 — How to Start the Rewrite: Preparation, Repository Strategy, Next Steps

Written 2026-09-17. Assumes the decisions in document 12 ("Resolved decisions") and the stack
in document 15. Calendar constraint: FRC kickoff is early January 2027 and the first events
are late February, so the rewrite must be configurable for the 2027 game by kickoff, roughly
15 weeks from now.

## 1. Repository and branching strategy

**Recommendation: same repository, a long-lived `v6` integration branch, `main` stays v5
until cutover, and the old code is preserved as a `v5` branch plus a tag, not as a folder.**

- Keep one repository (`HuskieRobotics/SPOT`) so stars, issues, documentation links, and
  other teams' bookmarks stay valid. A second repository fragments the community.
- Do the rewrite on a branch named `v6` whose tree is **replaced**, not edited in place: the
  first commit on `v6` deletes `src/`, `config/*.js`-era files, and `package.json`, and
  scaffolds the new app. Feature work happens in short-lived branches with pull requests
  targeting `v6`, reviewed and CI-tested like normal work.
- `main` keeps running the current app for the rest of the 2026 off-season. Bug fixes needed
  at off-season events land on `main` as today and are cherry-picked into the spec if they
  change behavior.
- Before cutover: tag `main` as `v5.2.0-final` and create a `v5` maintenance branch. Then merge
  `v6` into `main` (the tree replacement is intentional; do it with a merge commit so history
  stays linear for both lines). Anyone needing the old code checks out `v5` or the tag; the
  full history remains in the repository.
- Until cutover, `.github/dependabot.yml` and `.github/workflows/audit.yml` are on `main` as well
  as `v6`, identical, because GitHub reads Dependabot's settings and runs scheduled workflows
  only from the default branch (NF-14, #441). Both name `v6`: Dependabot's `target-branch`
  lines and the audit's `ref`. After the merge, remove those lines, so they watch `main`.
- Do **not** keep the old app in a `legacy/` subfolder of the new tree: it confuses tooling
  (two `package.json`s, two lockfiles, two Docker contexts), students, and search results.
  The one exception is assets that carry over unchanged (logo, field SVGs, icons, archived
  year configs, tutorial videos), which are copied into the new tree.
- Move this `claude/` folder to `docs/spec/` (done 2026-09-17) in the `v6` tree (and leave a copy on `main`),
  add a root `CLAUDE.md` that points at it, and treat it as the living requirements document.
  Every pull request references the requirement ids it implements (`SC-23`, `BL-298`, …) and
  tests are named by those ids so coverage is traceable.

## 2. Preparation that makes the rewrite efficient (Phase 0, about two weeks)

Do these before writing application code. Each one removes a class of rework later.

1. **Build the behavioral oracle from the legacy app.** This is the single highest-value step.
   - Obtain the MongoDB dump offered in answer 26 (one 2026 event is enough) and record the
     matching TBA responses (`/event/2026mnwi/matches`, `/teams`, `/coprs`) as JSON fixtures.
   - Run the _current_ pipeline headlessly in Node against those fixtures (the CommonJS
     `transformers2.js` path already exists) and save the resulting `dataset.teams` and
     derived `tmps` as golden expected output.
   - The rewrite's pipeline is done when it reproduces this output byte-for-byte (allowing
     for the known defects listed in document 12, which get their own expected values).
     **Status 2026-09-17: the oracle exists.** `tools/oracle/run.js` (no dependencies) with
     fixtures and golden outputs checked into the working tree (not yet committed):

   | Season | Run                                                                                                 | Result                                                                                                                                           |
   | ------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
   | 2025   | `2025ilch_official`, code `v4.2.0`, its default configs, enrichment off                             | 407 TMPs, 42 teams, 46 pipeline entries, 0 transformer errors, **0 unknown action ids** (so the `countActions` divergence has no effect on 2025) |
   | 2026   | `2026mnwi_official`, legacy v5 code (`main` commit `902db06`), its configs, TBA enrichment + OPR on | 435 TMPs, 48 teams, 74 entries, 0 errors, **32 unknown action ids** (see below)                                                                  |

   Golden files: `tools/oracle/golden/<event>-<checkout>/{teams,tmps,report}.json` (3 MB and
   9 MB). Regenerate with `tools/oracle/run-all.sh <v4.2.0 worktree> <v5 worktree>`; see
   `tools/oracle/README.md`. The TBA fixtures for `2025ilch` and `2026mnwi` are recorded under
   `tools/oracle/fixtures/tba/`.

   Findings from the real data that feed the spec:
   - 2026 unknown ids (present in TMPs but absent from `match-scouting.json`):
     TBA-synthetic `autoTowerRobot_None` (409) and `endGameTowerRobot_None` (399); phase
     combinations the catalog layer never listed, e.g. `autoAttemptL1` (16),
     `endgameAttemptClimb` (16), `teleopTransitionAttemptClimb` (3), `autoFallL1` (1);
     **third shifts** `activeShift3*` / `inactiveShift3*` (about 20 actions across 7 TMPs,
     the shift counter exceeded 2); and un-prefixed `teleop*` ids from scouters who never
     pressed a shift button (3 TMPs). Every one of these would have produced a corrupt QR
     payload had the device been offline (document 12, F-4, now evidenced). `knownActionIds`
     must therefore be derived (phase × button) rather than enumerated by hand, or the id
     encoding must not depend on an enumeration.
   - 2025 output contains 27 `"N/A"` strings from team `ratio` divide-by-zero handling (24 from
     the falsy `divByZero || "N/A"`, F-24, and 3 from the misplaced `timePerGamePiece` option,
     F-25; corrected 2026-11-19) and 96 `NaN` averages (teams without a value); 2026 contains 715 `NaN` rating averages
     (phase/metric combinations with no ratings) and 21 `undefined`s. The rewrite must decide
     how missing values are represented (document 12) and the golden files record the legacy
     representation.

   **Two-season oracle (decided 2026-09-17).** The oracle MUST cover **both 2026 and 2025**:
   2026 is atypical (qualitative ratings, shifts, `sumAverage`/`zoneActionRatingGroupings`),
   while 2025 exercises the typical path (`weightedSum` point scoring, `ratio` accuracy,
   `cycle` times, `countMatches`, `standardDeviation`, `averageScores.total` feeding Simulate
   Match and Auto Pick). Feasibility and what it takes:

   - The oracle is **pipeline-only** (TMPs in, dataset out). The 2026 phase-prefix composition
     was added to the scouting client in #250 and does not affect replaying stored 2025 TMPs,
     whose ids are explicit (`autoScoreCoral`, `teleopl4`, …).
   - **Decision (2026-09-17): generate the 2025 oracle from `v4.2.0`.** Changes made for 2026
     alter transformer semantics, so current code cannot reproduce what 2025 users saw; the
     oracle must come from a 2025-era checkout. Findings from the git history:

     | Ref          | Date       | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
     | ------------ | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
     | `v4.1.0`     | 2025-01-29 | 2025 kickoff release; `eventNumber: Number`; no headless path                                                                                                                                                                                                                                                                                                                                                                                                                    |
     | `a08dcbd`    | 2025-04-13 | last in-season commit on `main` (post-Midwest fixes #183–#186)                                                                                                                                                                                                                                                                                                                                                                                                                   |
     | **`v4.2.0`** | 2025-10-07 | post-season release; `eventNumber` is an ObjectId (#202) matching the **migrated 2025 database**; default configs are the cleaned-up 2025 set (`match-scouting2025v2`, the documented `analysis-pipeline` with `scores.*`, `cycles.*`, `standardDeviation`, `averages`, `averageScores`; the pipeline is kept as `config/v1/analysis-pipeline-2025-v4.2.0.json`, because `analysis-pipeline-2025v2.json` was recreated later and differs); has the `transformers2` headless path |

     `git diff a08dcbd v4.2.0 -- src/analysis/transformers` touches **no transformer logic**
     (only `_template2` and event-selection plumbing in `analysisPipeline.js`/`util.js`), so
     `v4.2.0` executes exactly the semantics that ran at 2025 events. Combined with the
     matching schema, the documented pipeline (the one the Configuration Guide describes),
     and the headless path, it is the best 2025 baseline. The in-season pipeline config
     (`analysis-pipeline-2025.json`, archived at HEAD) can optionally be run through the same
     `v4.2.0` code for a second golden set, since only the config differs.

   - **No config edits are needed** when running at the tag: each tag's own default
     `match-scouting.json` and `analysis-pipeline.json` are the 2025 files with the option
     names its `cycle.js` expects (`pickups`/`scores`/`misses`). The rename to
     `startAction`/`endAction` (#260, 2026) is therefore irrelevant to the 2025 oracle.
   - **Schema matches.** The 2025 database was migrated to ObjectId event numbers (#202) and
     `v4.2.0` expects ObjectIds, so `v4.2.0` can even be run as a real server against that
     database for a manual cross-check. The harness still reads TMPs from a `mongoexport`
     JSON file so runs are reproducible and CI never needs a database.
   - **The 2025-era client pipeline had no TBA enrichment** (score-breakdown synthetic actions
     arrived in #240 and OPR attachment in #257, both February 2026). The 2025 golden output
     therefore tests the transformer pipeline in isolation; the rewrite must run it with
     enrichment disabled (empty TBA mapping, no OPR strings). The 2026 oracle covers
     enrichment. TBA fixtures for 2025 are still recorded, for module smoke tests and for the
     restored Simulate Match feature, but are not oracle inputs.
   - **Harness design (version-independent).** A standalone Node script kept outside the
     legacy tree (`tools/oracle/`), given a checkout path, a season config directory, a TMP
     export file, and optional TBA fixtures. It reimplements the marker extraction that
     `analysis.js` performs (`__TMP__`/`__TEAM__` blocks evaluated with `DataTransformer`,
     `getPath`, `setPath`, `actionIds`, `matchScoutingConfig` in scope), runs the pipeline
     entries in order, optionally applies 2026-style enrichment, and writes normalized golden
     JSON (`teams`, derived `tmps`) per season and checkout. The same harness produces the
     2026 oracle from a v5 worktree, so both seasons use one tool. The legacy code needs no server,
     database, or Node 16; the transformers are plain JavaScript.
   - **Semantic divergences between `v4.2.0` and current transformers** (verified with
     `git diff v4.2.0 HEAD -- src/analysis/transformers`). The rewrite implements the
     _current_ semantics; the 2025 golden file records any expected difference.
     1. `countActions` with `all: true` (changed in #254, 2026-02-20): 2025 code counted only
        ids present in `match-scouting.json` and silently dropped any other id; current code
        also counts unknown ids (`out[id] = (out[id] || 0) + 1`). The 2025 pipeline uses
        `countActions(all)` for both `tmp` and `team`, so this **can** affect the 2025 golden
        output, but only if the exported 2025 TMPs contain ids outside the 53 in the config
        (for example from a mid-season button rename). The harness reports every unknown id
        it encounters; if there are none, the outputs are identical.
     2. `actionTime` (changed in the v5.0 merge #237): 2025 code treated a legitimate `ts` of
        `0` as "not found" (`!getPath(tmp, outputPath, false)`) and wrote the default; current
        code accepts an array of ids and uses a found-flag. The 2025 pipeline does **not** use
        `actionTime`, so no effect on the 2025 golden output.
     3. `ratio` divide-by-zero default (`Infinity` → `"N/A"`, #165) landed **before** `v4.2.0`,
        so it is not a divergence for this baseline. Note the 2025 pipeline's
        `timePerGamePiece` entry places `divByZero: 150000` **outside** `options` (the
        Configuration Guide reproduces the same typo), so teams with no scored game pieces get
        the string `"N/A"` at that path; the oracle captures this as-is and the rewrite's
        config validation (T-3) should flag unknown top-level keys. The accuracy ratios lose
        their configured `0` the same way (F-24, F-25 and the v6 decision in document 12).
        Renames only (`cycle` option names) and cosmetic changes (`standardDeviation` logging,
        `aggregateArray` comment) carry no semantic difference. New in 2026 and absent from the
        2025 pipeline: `removeDuplicates`, `averageTime`, `deepAverage`, `multiply`, `sumAverage`,
        `weightedSumAverage`, `zoneActionRatingGroupings`.

   Per-season oracle inputs:

   | Input                   | 2026                                                   | 2025                                                                                                    |
   | ----------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
   | Code checkout           | legacy v5 code (`main` commit `902db06`, v5.2.x)       | `v4.2.0`                                                                                                |
   | TMP export              | `mongoexport` of event `2026mnwi_official`             | `mongoexport` of the chosen 2025 event (e.g. `2025ilch_official`)                                       |
   | Configs                 | tag defaults                                           | `v4.2.0` defaults (documented 2025 pipeline); optionally also `analysis-pipeline-2025.json` (in-season) |
   | TBA fixtures            | `/event/2026mnwi/{matches,teams,coprs}` — oracle input | recorded for smoke tests only; not an oracle input                                                      |
   | Enrichment              | on (`TBA_OPR_STRINGS` as configured)                   | off                                                                                                     |
   | Expected-output caveats | F-2/F-3 if triggered                                   | divergence 1 above, only if unknown ids exist                                                           |

   **What the maintainer confirms for the 2025 run** (reduced checklist):
   1. Baseline is `v4.2.0` with its default configs (decided). Optionally also produce a golden
      set from the in-season `analysis-pipeline-2025.json` on the same code.
   2. The 2025 event to export from the migrated database.
   3. ~~That `countActions(all)` should count unknown ids in the rewrite~~ **Confirmed
      2026-09-17: keep today's behavior**; the harness lists any unknown ids found in the 2025
      export.

2. **Write the synthetic TMP generator** (required by T-4 and answer 45): given a
   `match-scouting.json`, produce rule-respecting random action queues for N teams × M matches,
   with a seed for reproducibility. Also run it through the legacy pipeline to extend the
   oracle beyond real data.
3. **Close the open decisions** that block the data model and config schema (each is one
   short discussion):
   - ~~composite action-id scheme vs. `{ id, phase, shift }` fields (A-22)~~ **decided
     2026-09-17**: actions carry `phase` and `segment` fields and the composite id stays
     derivable from them (document 20 §2.1); implement in step 5 and Phase 1;
   - start rules for entering a match (A-28, BL-34);
   - keep or drop the manual schedule (A-8);
   - security model: adopt R-32 and the per-event scouting join code, or a lighter variant;
   - extension mechanism details (runtime-served `extensions/` folder, document 15).
4. **Write the configuration schema v2 as JSON Schema** before any UI (**done**, see section 5): `match-scouting`,
   `analysis-pipeline`, `analysis-modules`, `qr`, and the new settings document. Include
   `knownActionIds`, `pauseMs`, explicit colors, configurable shift/A-Stop/filter bands, and
   the TBA enrichment mapping. Write a converter from the 2026 config and validate the
   archived configs to see how far they convert. JSON Schema also gives editor autocomplete,
   which directly serves the "students without programming experience" requirement.
5. **Write the data model v2 and the v5→v6 migration script** (document 03 hooks: flag
   metadata, `notes`, `tags`, no per-action `_id`, tenant/event scoping, `scouters`), including
   the `phase`/`segment` fields on each action and the split of legacy composite ids
   (document 20 §2.1).
6. **Scaffold the `v6` branch**: Next.js (App Router, TypeScript), Tailwind + shadcn with a
   tweakcn theme seeded from the current palette, ESLint/Prettier, Vitest, Playwright,
   MongoDB memory server for tests, GitHub Actions running all of it on every PR,
   `.env.example`, `deploy/aws` and `deploy/gcp` placeholders. No Docker (decided 2026-09-17). Merge this as the first PR so
   every later PR is tested from day one (NF-8).
7. **Record architecture decisions** as short ADR files in `docs/adr/` for: transport
   (SSE/polling), extension model, config storage, auth model, hosting. These are the
   decisions in document 15; writing them down prevents relitigating them in PR review.
8. **Set up the work tracking**: a `v6` label and milestone on GitHub, a project board with
   the phases below, and the backlog ids from document 16 mapped onto issues.

## 3. Build order (phased, each phase independently testable)

| Phase                         | Scope                                                                                                                                                                                                           | Exit criterion                                                                                                            |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 1. Core engine (no UI)        | Config loader + JSON Schema validation + converter; pipeline engine and all built-in transformers as pure TypeScript; synthetic generator; extension loader                                                     | Oracle tests pass on the real dump and synthetic data; T-2/T-3/T-4 green                                                  |
| 2. Scouting vertical slice    | Scouting client (landing, sign-in, waiting, grid, timer with hold and 2×, undo, executables, submission, IndexedDB, QR), session/assignment service (SSE or polling), admin match selection and scouter monitor | Playwright: two simulated scouters get assigned, scout, submit; data lands in MongoDB; offline path yields a scannable QR |
| 3. Analysis dashboard         | Team view, all built-in modules on Plotly, event switching, search, Compare, Filter Teams with configurable bands, client-side CSV, Simulate Match and Auto Pick behind config flags                            | Renders the oracle dataset; screenshot and smoke tests per module                                                         |
| 4. Operations                 | Edit page (flags, delete, unscouted), QR scanner, settings UI replacing the wizard (R-32), deploy recipes for EC2 and Cloud Run, migration script run against the real dump, demo mode (DM-MODE-1 to 6, #374)   | End-to-end suite green; deployed to a staging EC2 instance; a public demo instance scouts and shows a match end to end    |
| 5. Hardening and backlog core | BL-7, BL-43, accessibility pass, docs (Quickstart, Configuration Guide, Usage Guide rewritten from this spec); BL-93, BL-54, BL-116 and BL-33 moved to phase 2 (§5)                                             | Configure the 2027 game from the schema alone after kickoff                                                               |
| 6. Cutover                    | Rehearsal on 2025's real records (#485); Week 0 on v6 alone, checked against TBA's results (#486, decided 2026-12-09); tag `v5.2.0-final`; merge `v6` to `main`                                                 | First 2027 event scouted on v6                                                                                            |

Phases 1 and 3 could proceed in parallel with phase 2 once the config schema and data model are
fixed, which is why Phase 0 items 4 and 5 come first. With one developer (section 4), they are
instead built in order, with the pieces the two date gates below need pulled forward.

### 3.1 Date gates for the 2027 season (decided 2026-11-19)

v6 does not have to be finished by kickoff. It has to meet two gates, and the phases are cut
to fit them rather than the other way round. v5 stays on `main` throughout, so missing a gate
delays v6, not scouting.

**Gate K: configurable at kickoff, 2027-01-09** (the BIOCORE reveal). Within days of the reveal,
students without programming experience start writing the four JSON files for the new game.
They must be able to tell whether an edit is right **before any 2027 match has been played**,
so the gate is about authoring and previewing a configuration, not about running an event.

| Id  | Ready means                                                                                                                                                                                                                                                                                                                                                                              | From               |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| K-1 | Phase 1 complete: the engine runs any valid pipeline and reproduces the oracle on the real and synthetic sets.                                                                                                                                                                                                                                                                           | Phase 1            |
| K-2 | `npm run config:check` validates all four files (three since #358) and the references between them (every action id the pipeline or a module names exists in `match-scouting.json` or is a pipeline output; the QR id enumeration fits its 8 bits), with messages a student can act on: file, location, what is wrong, what to try. Editor autocomplete already works.                   | Phase 1 (T-3)      |
| K-3 | Configuration preview without an event: generate synthetic matches from the new `match-scouting.json`, run the new pipeline over them, and show each team's output. This is the synthetic generator's main job in 2027.                                                                                                                                                                  | Phase 1, doc 22    |
| K-4 | Configuration Guide for v2, written for students (`docs/configuration-guide/`, #321): 2025 as the worked example of a typical game and 2026 for segments, from documents 04, 13 and 20, with a tutorial a test keeps working.                                                                                                                                                            | Phase 5, pulled in |
| K-5 | Scouting-screen preview: a page that renders `match-scouting.json` as the scouting grid, with layers, phases and segments on the timer, every button type, and undo, standalone with no server or sessions. It is the first piece of phase 2, so nothing is thrown away.                                                                                                                 | Phase 2, pulled in |
| K-6 | New-game checklist: everything students must do for a new game after kickoff, in order, each with the file, how to check it, and when it can be done (some items wait for TBA to publish the game's score-breakdown fields). `docs/configuration-guide/new-game-checklist.md` (#333), a page of the Configuration Guide; a change that adds per-game work adds a line there (CLAUDE.md). | Phase 5, pulled in |

K-6 is written with K-4. Built in that order; K-5 is the first to slip, because K-2 to K-4 already let a student write
and check a configuration. At kickoff the 2026 files move to `config/seasons/2026/` and the
drift test in `config-active.test.ts` is deleted (`config/README.md`).

**Gate W: testable at Week 0, about 2027-02-20.** FIRST had not published the 2027 Week 0 date
on 2026-11-19; confirm it and adjust. The aim is to scout real matches on v6, phase 6's first
event. Decided 2026-12-09: on v6 alone, checked for lost data against TBA's results (#486). The
comparison with the legacy app's data is the rehearsal's, before kickoff, on 2025's real records
(#485). Deployed on a staging EC2 instance by about 2027-02-13, so there is a week for a dry run
with students acting as scouters.

| Id  | Ready means                                                                                                                                                                                                                    | From             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| W-1 | Phase 2 complete: scouting client, sessions and assignment, sync, the offline path with QR, admin match selection, schedule from TBA and manual.                                                                               | Phase 2          |
| W-2 | Phase 3 core: team view with the modules the 2027 configuration uses, event switching, search. Compare, Filter Teams, CSV, Simulate Match and Auto Pick can follow. **Met** (#392, §5).                                        | Phase 3, partial |
| W-3 | From phase 4: the EC2 recipe, the QR scanner, and the edit page's flag and delete. Settings come from environment variables; the settings UI, the Cloud Run recipe and the real-dump migration can follow. **Met** (#417, §5). | Phase 4, partial |

After Week 0, the rest of phases 3 and 4, then phase 5, then cutover (phase 6) once v6 has
scouted an event without losing data.

## 4. Working practices that keep it efficient

- **Per-season work goes on the new-game checklist (K-6).** A change that adds something
  students must do for each new game (a configuration value to fill in, a constant to verify,
  data to wait for) adds a line to `docs/configuration-guide/new-game-checklist.md` in the same
  PR, and explains it in the guide chapter it belongs to, so the checklist is complete at kickoff.
- **Spec-driven pull requests.** PR description lists requirement ids implemented and tests
  added; reviewers check the spec, not the old code.
- **Legacy code is reference, not template.** Read `v5` to answer "what did it do", never
  port a file line by line; the spec already extracted the behavior, and much of the old code
  is duplicated per feature.
- **Keep the oracle honest.** The golden files are never edited. When the rewrite deliberately
  diverges from legacy output (fixing a defect in document 12), the same PR adds a rule to
  `tools/oracle/divergences.json` that cites the defect id and says which values it accepts.
  `tests/unit/oracle-compare.test.ts` pins how many values each rule accepts, so a rule cannot
  quietly grow (`tools/oracle/README.md`).
- **Audit each phase before closing it.** Issues cite the requirements they touch, which checks
  one direction only. The last issue of a phase checks the other: every requirement the phase
  owns is built and tested or moved on purpose, decisions made along the way are in the spec
  text, and rules that were only implied are written down. The result is recorded in
  document 23.
- **One phase at a time** (decided 2026-11-19). Students are unlikely to build any phase before
  the end of 2026; at most they review and give feedback. The maintainer builds the phases in
  order, each finished to its exit criterion before the next begins, rather than running
  phases in parallel; the exceptions are the pieces the date gates pull forward (section 3.1). Pure TypeScript with heavy tests (phase 1) and the phase 3 modules remain
  the best places for students to join later.
- **Time-box the stack decision.** If SSE proves awkward in the first week of phase 2, fall
  back to polling (answer 50 allows it) rather than adding a custom server.

## 5. Status and next steps

Last updated 2026-12-09. **Phases 0 to 4 are complete, and so are gates K, W-1, W-2 and W-3.
Phase 5 is built and audited (#448). What is left of it is for people: the guides followed by
someone new to them (#445, #446), and its exit criterion after kickoff, 2027-01-09 (#447).**
Phase 6, the cutover, follows it. Phase 0 items are numbered as in section 2.

| #   | Phase 0 item                       | Status                                                                                                                                                                                                                                                                                                                                   |
| --- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Fixtures and the behavioral oracle | **Done.** 2025 golden output from tag `v4.2.0` and 2026 from v5 commit `902db06`, with TBA fixtures for both, in `tools/oracle/`.                                                                                                                                                                                                        |
| 2   | Synthetic TMP generator            | **Done.** Document 22: a headless model of the scouting rules driven by `match-scouting.json`, reproducible from a seed, validated against the data model. Generated sets for both seasons have been run through the legacy pipelines (2026-11-19), so the oracle has synthetic golden output beside the real events (document 22 §3.1). |
| 3   | Close the five open decisions      | **Done, 5 of 5.** Composite ids (document 20 §2.1), security model (ADR 0004), extension mechanism (ADR 0005), start rules (ADR 0006) and the manual schedule (kept, D-4) are all settled.                                                                                                                                               |
| 4   | Configuration schema v2            | **Done.** PR #304: four JSON Schemas, types, Ajv validator, derived known ids, v1 → v2 converter, active 2026 config, 2025 example (document 20).                                                                                                                                                                                        |
| 5   | Data model v2 and migration        | **Done.** Document 21: three document schemas, the placement logic, and the v5 to v6 migration with a CLI. Revised 2026-11-19 for issue #308: a robot is a string team key (`"2338B"`), not a number (DM-1a, BL-308).                                                                                                                    |
| 6   | Scaffold with CI                   | **Done.** Commit `df772fa`: Next.js, Tailwind, shadcn, Vitest, Playwright, GitHub Actions, no Docker. Completed 2026-11-19 with the MongoDB driver and an in-memory MongoDB for tests (CI caches the binary), a theme seeded from the v5 palette in tweakcn format, and `deploy/aws`, `deploy/gcp` placeholders.                         |
| 7   | Architecture decision records      | **Done.** `docs/adr/` holds six records: transport, hosting, configuration storage, authentication and privacy, extension model, scouter sessions and match start.                                                                                                                                                                       |
| 8   | Work tracking                      | **Done** (2026-11-19). Labels `v6`, `v6-later` and `v6-superseded` classify every open issue as document 16 does; milestones "v6 Phase 1" to "v6 Phase 6" carry the in-scope issues by the phase table in section 3. No project board: with one developer, the labels and milestones are enough.                                         |

**Phase 1, the core engine, is complete** (2026-11-21): issues #310 to #320 and #326 on the
"v6 Phase 1" milestone. The engine reproduces all four golden sets entry by entry, apart from
the reviewed divergences (T-4), and the audit of the design documents against what was built
is document 23 (#330). Gate K is met: K-1 (Phase 1), K-2 (#317), K-3 (#318), K-4 (#321),
K-5 (#322) and K-6 (#333), seven weeks before kickoff.

**K-5, the scouting-screen preview (#322)**, is the first piece of phase 2: the scouting rules as
a pure state machine (`src/scouting/`, document 05) and the screen's components
(`src/components/scouting/`), which the scouting client (#359) wraps. It decided how the application
loads the four files (document 20 CS-17).

**Phase 2's exit criterion is met** (2026-11-26, #363): `tests/e2e/acceptance.spec.ts`, run in
CI with the rest of the browser tests (T-1), has two scouters on phones and an admin page run
matches from TBA's recorded schedule (T-9) against `next start` and the in-memory MongoDB. Both
records land in MongoDB, valid, with the right team, match, event and scouter. It also plays the
two reconnection paths of T-6a, and reads a QR code made with no connection back to the very
record MongoDB stores. With it, gate W-1 is met: the scouting client, sessions and assignment,
sync, the offline path with QR, admin match selection, and the schedule from TBA and typed by
hand all work together.

**Phase 2 is complete** (audited 2026-11-26, #364): every requirement it owns is built and
tested or moved to a later phase on purpose, and document 23 records the audit. It was broken
into issues #351 to #364 on the "v6 Phase 2" milestone (2026-11-22),
in build order: the database layer, the admin password and join code, scouter sessions as pure
TypeScript, their transport, the match schedule, the roster and sign-in, the admin page, the QR
codec, the scouting client, submission and sync, offline scouting, extension executables, the
acceptance test of the exit criterion, and the audit. Four phase 5 backlog items moved into
phase 2 because a phase 2 requirement already demands them: BL-93 (OF-2's pending list), BL-54
(the session model re-assigns waiting scouters), BL-116 and BL-33 (the admin page's labelled
controls, AD-4b, and several admins at once, RT-14b).

**Phase 3** was broken into issues #382 to #393 on the "v6 Phase 3" milestone
(2026-11-26), in build order: the public data routes (the dataset, events, teams and TBA data,
with the decision on the manual data hooks, #345), the dashboard with event switching, the team
list and search, the text modules, the chart modules on Plotly, the heatmap, Compare Team Scores
and Filter Teams, the CSV in the browser, Simulate Match and Auto Pick behind configuration
flags, offline analysis, extension modules, the acceptance test of the exit criterion, and the
audit. Gate W-2's core is the first five (#382 to #386); the rest can follow Week 0, though
offline analysis (#390) should come before the first event. Five older issues close through
them: #90 and #345 through #382, #209 through #383, #232 through #388, and #299 through #389.

**Phase 3's exit criterion is met** (2026-11-27, #392), and with it gate W-2. The browser tests,
run in CI with the rest (T-1), draw the dashboard on the oracle's two real events, 2025ilch and
2026mnwi, migrated from their v5 exports, with their recorded TBA data (T-9):

- every built-in module draws with data and shows No Data without it, and matches a screenshot in
  light and dark mode on a phone and a desktop (`tests/e2e/modules.spec.ts`);
- the analysis journey of T-7: an event chosen, a team found and opened, the bubble graph, and
  Filter Teams (`tests/e2e/analysis.spec.ts`);
- for three teams at each event, every value the team view's Stats show is the golden output's,
  or a reviewed divergence accepts the difference (T-4, `tests/e2e/oracle.spec.ts`).

The active 2026 analysis files had 11 errors, each a name that matched nothing in v5 too; they
are fixed, so every 2026 module shows data (document 12 F-29). Gate W-2 asked for the modules the
2027 configuration uses; it is met because every built-in module is tested, whichever the 2027
files choose.

**Phase 3 is complete** (audited 2026-11-27, #393): every requirement it owns is built and
tested or moved to a later phase on purpose, and document 23 records the audit. Two are moved:
AN-8, records a device has scanned shown in its own analysis, goes with the QR scanner, and
AN-27's DEMO label with demo mode, both in Phase 4.

**Phase 4** was broken into issues #410 to #418 on the "v6 Phase 4" milestone (2026-11-27),
with demo mode (#374) placed among them. In build order:

1. the edit page's records, with flag and delete (#410);
2. the QR scanner, online and offline (#411);
3. the EC2 recipe, with a health check and a clean stop (#412);
4. the settings page and first run (#413);
5. the rest of the edit page: unscouted robots, merging scouters, and corrections (#414);
6. the Cloud Run recipe (#415);
7. the migration written to MongoDB and run against v5's database (#416);
8. demo mode (#374);
9. the acceptance test of the exit criterion (#417);
10. the audit (#418).

Gate W-3 (about 2027-02-20) is the first three. Settings come from environment variables until
#413, and the rest can follow Week 0. The staging and demo instances need the team's AWS and
Google Cloud accounts, so the maintainer deploys them from the recipes (#412, #415, #417).
#218 closes through #374.

**Demo mode (#374)** is in phase 4 but not in gate W-3: Team 3061's events don't need it, but
other teams need it to evaluate SPOT without installing anything (document 01). It comes after
submission (#360) and the phase 3 team view, because its whole path ends with the scouted match
in analysis. It replaces #218, which only tidied v5's label code. Added 2026-11-24.

**Phase 4's exit criterion is met** (2026-11-30, #417), and with it gate W-3:

- **The browser test** `tests/e2e/event-day.spec.ts`, run in CI with the rest (T-1), plays an
  event from start to finish with the pieces of Phase 4 together. An admin creates the event from
  the admin page and runs Qual 1 from TBA's recorded schedule (T-9). Three scouters scout it, one
  with no connection. The admin scans a picture of that phone's QR code, flags one record and
  deletes another on the edit page, and the public analysis page shows the two records left, the
  flag, and an action scouted with no connection. MongoDB is read at each step. The phone, back
  online, sends its record too, and it is not stored twice.
- **Staging:** an EC2 instance deployed from the recipe (#412) passes all four checks of
  `npm run deploy:check`, and SPOT comes back by itself after a reboot. The
  recipe's fixes from that run are in #423. The maintainer then played an event on it with
  phones, as the browser test does: a match scouted with one phone offline and its QR code
  scanned, a record flagged and another deleted, and the analysis page showing the rest.
- **Demo:** the staging server, switched to demo mode with a database of its own as
  `deploy/README.md` describes, ran DM-MODE-1's path by hand: land, sign in with the demo's join
  code, scout a match, submit, and see the record in analysis. It went back to staging after.
  A lasting public demo, for other teams to try, is #440.

The test found two defects, both fixed. The QR scanner dropped, without a word, a code read
before the page had loaded the events and configuration it reads codes with (document 07,
AD-19). And when phones signed in to a new event at the same moment, each saving its schedule
from TBA, a save could fail with a duplicate key, because MongoDB does not retry SPOT's upserts
(document 21 §6).

**Phase 4 is complete** (audited 2026-11-30, #418): every requirement Phase 4 owns is built and
tested, or replaced, and document 23 records the audit. The two items it left for the maintainer
are done: the Cloud Run recipe's run (#415, ST-13 and ST-14) passed all four checks of
`npm run deploy:check`, and the demo ran on the staging server (#417).

**Phase 5** was broken into issues #440 to #449 on the "v6 Phase 5" milestone (2026-12-01). In
build order:

1. dependencies: Next 16.4.6, which fixes critical advisories, and the rest of `npm audit`, then
   Dependabot on `v6` (#441);
2. database backups: a download for admins, a timed copy on EC2, and a tested restore (#449);
3. portrait: the scouting screen asks to turn the phone, and the other pages work upright
   (BL-43, #442);
4. iPhones and iPads: the browser tests on WebKit, and a match scouted on a real iPhone (#443);
5. the accessibility pass (BL-7, NF-9, #444);
6. a lasting public demo beside the staging server: the 2025 game, with made-up teams (#440);
7. the Usage Guide (#445);
8. the Quickstart (#446);
9. the acceptance test of the exit criterion: a rehearsal before kickoff, then the 2027 game
   configured after it (#447);
10. the audit (#448).

The Configuration Guide that §3 lists is done (K-4). Four issues are not in §3's scope: the
dependencies (#441) and backups (#449), which came up on 2026-12-01; iPhones (#443), which
document 16 counts as covered but no test checked; and the demo (#440), which Phase 4 left.
Six older issues close through them: #43, #4 and #44 through #442, #8 and #5 through #443, and
#7 through #444.

**Phase 5 is built** (2026-12-02, updated 2026-12-09). Issues #440 to #444 and #449 are done,
and the six older ones closed through them. The Usage Guide (#445) and the Quickstart (#446) are
written, and CI checks them. Five more issues came up along the way: #451 (an iPhone's camera
cut-out and zoom), #463 (EC2's secrets come from `spot.env` only), #471 (the menu button's size,
found on a real iPhone), #476 (the Periods chapter for a student who knows v5, from a student's
review of the Configuration Guide, and `rules.locks` renamed `rules.buttonLocks`) and #481 (Next's upgrade reminders off, after Next 16.5). The
audit (#448) is document 23's Phase 5 section. What is left is for people, not code:

- the Usage Guide and the Quickstart, each followed by someone new to it, and what they got
  stuck on fixed (#445, #446);
- the exit criterion (#447): before kickoff, a student writes a past game's configuration from
  the Configuration Guide alone; after it, students write 2027's, and it becomes the active
  season. Then document 23 and this section record it as met, and Phase 6 begins.

**Phase 6**, the cutover, was broken into issues #484 to #491 on the "v6 Phase 6" milestone
(2026-12-09). In build order:

1. a command that compares a parallel run's two datasets, robot by robot (#484);
2. a rehearsal before kickoff: ten 2025 matches scouted from video on v6, compared with 2025's
   real records (#485);
3. the production server for 2027, with v5's data, by about 2027-02-13 (#487);
4. Week 0 scouted on v6 alone, checked for lost data against TBA's results (#486);
5. the cutover: the tag, the `v5` branch, and `v6` merged into `main` (#488);
6. after it: v5, the old issues and the labels (#489);
7. the acceptance test, the first 2027 event scouted on v6 (#490);
8. the audit (#491).

The rehearsal is not in §3's table. It tries v6 and the comparison on a typical game while
students have time, with no legacy server: the legacy side is the 2025 records the oracle already
has (decided 2026-12-09).

Section 2 assumed about 15 weeks to kickoff and a team of students; the gates replace that
assumption.

### 5.1 The two blocking decisions, as settled on 2026-09-17

**Security and privacy** (SEC-1 to SEC-10 in document 12, rationale in
[ADR 0004](../adr/0004-authentication-and-privacy.md)). Reads are public by choice, because
Team 3061 is an open alliance team. Writes carry a per-event join code so a public server
cannot be polluted. Admin actions, which include flagging, deleting, the scanner's undo,
restart, demo mode, the schedule and settings, sit behind one shared password from the
environment. Scouters are identified by student ID, with a `scouters` record mapping the id to
a full name that only admins see; public views carry no scouter information at all. Credentials
are checked when data reaches the server, not while scouting, so a multi-day offline event
keeps working.

**Extension model** ([ADR 0005](../adr/0005-extension-model.md)). An extension is custom code,
meaning a transformer, module or executable, not a configuration edit. Whoever writes one has
programming expertise, so extensions are registered at build time: write the file, add one
import line, rebuild. No runtime folder scan, no public runtime API, no upload path, and
installing one needs filesystem access to the host. Every extension must declare a JSON Schema
for its options, so extension options are validated as strictly as built-in ones. CSV export
moves to the browser, which removes the duplicate query and the server-side `eval`, lets the
export work offline, and leaves the pipeline with one execution environment.

Both decisions feed step 5 directly: the data model needs the `scouters` collection, the event
code on the event document, and no scouter fields in public projections.

**Scouter sessions and match start** ([ADR 0006](../adr/0006-scouter-sessions-and-match-start.md),
decided 2026-09-17). Sessions are keyed by student ID rather than by connection, which is the
root cause of a scouter appearing twice in the admin view after a reconnect (F-20 to F-23). A
disconnected scouter keeps their robot, comes back to the same assignment, and survives a page
reload; disconnected entries stay visible to admins instead of being pruned. Match start offers
admin force-start scoped to the current match, a configurable quorum defaulting to six, and the
issue-34 "someone else started" rule, off by default. Reconnection gets its own test suite
(T-6a).

**Data model choices** (decided 2026-09-17, recorded against document 03). A missing value is
`null` everywhere, so modules render one thing as "No Data" (DM-1b). A robot was to be the FRC
team number as a Number on every path (DM-1a); revised 2026-11-19 to a string team key named
`team`, so the "B" robots of off-season events fit (`"2338B"`, BL-308). Every document carries `tenantId` from day one so
a hosted instance never has to migrate live scouting data (DM-7f). The migration covers the
2025 and 2026 seasons only and is verified by re-running the oracle against migrated data
(DM-7g). The QR payload gains a 16-bit configuration fingerprint so a code generated before a
configuration edit is refused rather than silently decoded wrong (DM-15a).
