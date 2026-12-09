<div align="center">
  <img src="public/img/SPOTBanner.jpg" width="50%">
</div>

# SPOT — Scouting Platforms On Time (v6, in development)

SPOT is an open-source, configuration-driven match-scouting platform for FRC, developed by
Team 3061 Huskie Robotics. **This branch is the v6 rewrite** (Next.js, Tailwind/shadcn,
MongoDB). It is not yet usable at events.

- The current production app (v5, Express/EJS) is on `main` until cutover and on the `v5`
  branch afterwards. Its documentation links are in that branch's README.
- Try it with nothing to install on the public demo,
  [spotdemo.team3061.org](https://spotdemo.team3061.org): scout a match of the 2025 game and see
  it in analysis. Its teams and results are made up (`deploy/README.md`, "The public demo").
- A team new to SPOT: the [Quickstart](docs/quickstart.md), from nothing to a scouted match on a
  server of your own.
- Students configuring SPOT for a game: start with the
  [Configuration Guide](docs/configuration-guide/README.md).
- Scouters, scouting admins and readers of the data at an event: the
  [Usage Guide](docs/usage-guide/README.md), with an event-day checklist.
- The full requirements specification for the rewrite is in [`docs/spec/`](docs/spec/README.md).
- The legacy behavioral oracle (golden analysis output for 2025 and 2026 real data, plus synthetic sets for both seasons) is in
  [`tools/oracle/`](tools/oracle/README.md).
- Legacy v1 configuration files (2022–2026) are in [`config/v1/`](config/v1/README.md).

## Status

Phases 0 (preparation), 1 (core engine), 2 (the scouting vertical slice), 3 (the analysis
dashboard) and 4 (operations: the edit page, the QR scanner, settings, deployment to EC2 and
Cloud Run, migration and demo mode) are complete. Gate K is met: students can write a new game's
configuration, check it, and preview it before any match is played. So are gates W-1, W-2 and W-3: scouters sign in, are
assigned robots, scout and submit, online or with a QR code offline, and an admin runs the
matches; the dashboard shows every module on an event's data, online or offline; and an admin
scans QR codes, flags and deletes records, and deploys SPOT to EC2 from the recipe. That is
gate W: v6 can be tested beside v5 at Week 0. Phase 5 (hardening and the backlog core) is
built and audited: phones held upright and iPhones, accessibility, backups, dependency updates,
the public demo, and the Usage Guide and Quickstart. What is left is for people: someone new
following each guide, and the exit criterion, the 2027 game configured from the guide after
kickoff (2027-01-09). Then comes Phase 6, the cutover. Live status
is in `docs/spec/17-rewrite-plan-and-next-steps.md` §5, and work is tracked by the "v6 Phase N"
milestones on GitHub. The app skeleton, test tooling, and CI verify every pull request
automatically (`docs/spec/02-architecture.md`, NF-8).

## Getting started (developers)

```sh
node -v            # Node 24 (see .nvmrc)
npm ci
cp .env.example .env.local   # fill in values
npm run dev        # http://localhost:3000
```

Quality gates: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`,
`npm run test:e2e` (Playwright: Chromium, and WebKit for an iPhone's tests). The first test run downloads the MongoDB the tests use,
about 140 MB, which takes a minute.

### Install scripts (`allowScripts`)

A package can run a script as npm installs it. `allowScripts` in `package.json` says which may:

- `esbuild` and `unrs-resolver` may: they check the native programs that `tsx` and ESLint use;
- `mongodb-memory-server` may not: its script downloads the tests' MongoDB, which the tests do
  themselves on first use, so a server installing SPOT never downloads it;
- `fsevents` (macOS only) may not: it ships its program and needs no script.

npm 11 warns about a package with a script that the list does not cover, and npm 12 will not run
its script at all. When a new dependency brings one, find out what the script does, then
`npm install-scripts approve <package> --no-allow-scripts-pin` or
`npm install-scripts deny <package>`. Names without versions mean an update needs no new
approval.

### Dependency updates

Every Monday, Dependabot opens a pull request with every minor and patch update, and one for each
major update (NF-14, `.github/dependabot.yml`). Review it like any other pull request: CI runs
every test, the screenshots included. A major update may need code changes, so read the package's
release notes first.

If a pull request fails the test "every package's peer dependencies are met", it updates a package
past the range another package lists (`npm ls` names it). npm would install it anyway, printing a
page of `ERESOLVE` warnings. Close the pull request with the comment
`@dependabot ignore this major version`. Dependabot then skips that version; once the other package
lists it (`npm view <package> peerDependencies`), update it in a pull request of your own with
`npm install <package>@<version>`.

ESLint 10 is the exception (#461): `eslint-config-next`'s import, jsx-a11y and react plugins don't
list it yet but work on it, so `overrides` in `package.json` tells npm they accept it, and a test
checks that their rules still run. When `npm view eslint-plugin-react peerDependencies` lists ESLint
10, remove those three from `overrides` and from that test.

If a pull request fails the test "AGENTS.md is what this Next's `next dev` writes", the update
changed the instructions for AI coding agents that `next dev` keeps in `AGENTS.md`; CI doesn't run
`next dev`, so the test does what it would. Check out the pull request's branch, run `npm ci` and
then `npm run dev` once, stop it, and push the changed `AGENTS.md` to that branch. Dependabot no
longer updates a pull request someone else has pushed to, so merge it soon after. Next's own upgrade
reminders stay off (`experimental.agentUpgrade: false` in `next.config.ts`): these pull requests
bring the same updates.

Also every Monday, the **Audit** workflow checks what the server installs for known security
advisories (`npm audit --omit=dev --audit-level=high`), and GitHub emails the maintainer when it
finds one. Fix it with `npm audit fix`, without `--force`, or by merging Dependabot's next pull
request. To run it now, open the repository's **Actions** tab, choose **Audit**, and press **Run
workflow**.

### Screenshots

`tests/e2e/modules.spec.ts` compares every analysis module with a screenshot, in light and dark
mode, on a phone and a desktop (#392). The screenshots are taken on Linux, where CI runs, because
macOS and Windows draw text a little differently; on those systems the comparison is skipped and
the rest of the test still runs. They are committed under `tests/e2e/__screenshots__/`.

When a change is meant to alter how a module looks:

1. Delete the screenshots it changes from `tests/e2e/__screenshots__/modules.spec.ts/`, and push.
2. CI writes the missing screenshots and fails, saying which. Look at them in the run's
   `screenshots` artifact, or download it into a new folder with
   `gh run download <run id> -n screenshots -D <new folder>` (it won't write over files that are
   already there).
3. If they look right, copy them into `tests/e2e/__screenshots__/modules.spec.ts/` and commit
   them; the next run passes.

A screenshot that differs without a change meant to alter it is a bug: the run's
`playwright-report` artifact shows the expected image, the actual one and their difference.

The [Usage Guide](docs/usage-guide/README.md)'s pictures are screenshots too, taken by
`tests/e2e/usage-guide.spec.ts` on a server of their own, with made-up scouters, and compared the
same way (#445). They are in `docs/usage-guide/images/`, beside the guide. When a change alters a
page the guide shows, delete its picture there and push. CI writes it again and fails; the run's
`guide-screenshots` artifact has it (`gh run download <run id> -n guide-screenshots -D <new
folder>`). Copy it into `docs/usage-guide/images/`, check that the guide's words still match it,
and commit it. The scouting screen's picture shows the season's buttons,
so a new game changes it (the new-game checklist says so).

### Accessibility

SPOT aims for WCAG 2.2 AA (NF-9, `docs/spec/02-architecture.md`). Two checks keep it there:

- `npm run lint` runs jsx-a11y's rules, which find a control with no name, or something clickable
  that a keyboard can't reach.
- `tests/e2e/accessibility.spec.ts` runs axe on every page, in light and dark mode. A failure
  names the rule, the element and what is wrong, such as "insufficient color contrast of 3.9",
  with a link to axe's page for the rule, which says how to fix it.

For text, use the theme's text colors (`text-foreground`, `text-muted-foreground`, `text-link`,
`text-success`, `text-destructive`), not the chart colors, which are too light for text in light
mode.

### From VS Code's Run and Debug list

`.vscode/launch.json` puts these commands in VS Code's **Run and Debug** list (Ctrl+Shift+D), so
nobody has to remember or type them (NF-13). Choose an entry and press F5. Each runs with the
debugger attached, so a breakpoint in a script or a test stops there. The three entries that
start SPOT run Next directly and show its output in the Debug Console, because VS Code opens the
browser only for an address printed there, not in a terminal. The others run their npm script
in a terminal. Next runs one dev server per folder, so stop **Run SPOT** before starting
**Debug SPOT in Chrome** or the preview; a second one exits.

| Entry                                                | Notes                                                                                                                                                                                                 |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Run SPOT (npm run dev)**                           | Opens the home page in the default browser once the server is ready.                                                                                                                                  |
| **Scouting-screen preview (npm run dev)**            | The same, opening `/scouting-preview`.                                                                                                                                                                |
| **Debug SPOT in Chrome**                             | Starts the dev server and a Chrome window that VS Code controls, so breakpoints stop in both server and browser code (Next's debugging guide). For Edge, change `debugWithChrome` to `debugWithEdge`. |
| **Check a season (npm run config:check)**            | Asks for the folder.                                                                                                                                                                                  |
| **Preview a season (npm run config:preview)**        | Asks for the folder and how much to show.                                                                                                                                                             |
| **Unit tests (npm test)**                            | All of them.                                                                                                                                                                                          |
| **Unit tests in the open file (npm test)**           | The test file in the editor. Set a breakpoint first to step through a test.                                                                                                                           |
| **Browser tests (npm run test:e2e)**                 | Needs `npx playwright install chromium webkit` once, and either SPOT running (**Run SPOT**) or a build (**Build SPOT**).                                                                              |
| **Compare with the oracle (npm run oracle:compare)** | Every set.                                                                                                                                                                                            |
| **Lint (npm run lint)**                              |                                                                                                                                                                                                       |
| **Typecheck (npm run typecheck)**                    |                                                                                                                                                                                                       |
| **Format every file (npm run format)**               |                                                                                                                                                                                                       |
| **Build SPOT (npm run build)**                       |                                                                                                                                                                                                       |

Each entry runs one npm script. None chains commands with `&&`, because Windows PowerShell 5.1,
the default terminal on many school computers, refuses it. Commands with other arguments
(`config:convert`, `oracle`, `migrate`, `generate`) are still typed.

## Deployment targets

AWS EC2 (Team 3061) and Google Cloud (other teams). The app is cloud-neutral and runs as plain
Node (`npm run build && npm start`), no Docker required. The EC2 recipe is
[`deploy/aws/README.md`](deploy/aws/README.md): pm2, nginx with HTTPS, one command to update and
one to go back. The Cloud Run recipe is [`deploy/gcp/README.md`](deploy/gcp/README.md): one
script, run in Cloud Shell, asks for the secrets and deploys from source. Check any deployed server with
`npm run deploy:check -- https://<its address>`.

## Contributing

See `.github/CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and `CLAUDE.md` (working rules,
including citing requirement ids in pull requests). License: Apache 2.0.
