/**
 * pm2's settings for SPOT on EC2 (#412; README.md beside this file). `update.sh` starts SPOT
 * with them; `tests/unit/deploy.test.ts` keeps the settings that matter from changing by mistake.
 *
 * The public demo (#440) runs beside it when its secrets are there (`shared/spot-demo.env`, the
 * README's "The public demo beside it"): the same release, on its own port, with its own database
 * and password. Without that file, SPOT runs alone.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- pm2 reads this file as CommonJS
const { existsSync } = require("node:fs");

const SPOT = process.env.SPOT_HOME || "/srv/spot";

/** One SPOT: its pm2 name, the port nginx sends its site to, and its secrets file. */
function spot(name, port, envFile) {
  return {
    name,
    // The release `update.sh` built and switched to.
    cwd: `${SPOT}/current`,
    script: "node_modules/next/dist/bin/next",
    // Only nginx, on the same machine, talks to SPOT.
    args: `start --hostname 127.0.0.1 --port ${port}`,
    // One process owns the scouter registry (AR-21): never cluster mode, never two.
    exec_mode: "fork",
    instances: 1,
    // The secrets, kept outside every release (ADR 0003), read by Node itself.
    node_args: `--env-file=${SPOT}/shared/${envFile}`,
    // pm2 passes on the environment of the terminal that starts SPOT, and Node lets that win over
    // --env-file. A terminal where `read -rs` exported a password or a MONGODB_URI (for
    // deploy:check, a backup, a restore or the migration) would hand SPOT another's (#463): the
    // demo's password, or a scratch database. These names come from the secrets file only.
    filter_env: ["MONGODB_URI", "SPOT_", "TBA_"],
    env: {
      NODE_ENV: "production",
      // SPOT handles pm2's stop signal itself, saving the registry first
      // (src/server/shutdown.ts); Next's own handler would wait for the scouters' streams.
      NEXT_MANUAL_SIG_HANDLE: "true",
    },
    // pm2 sends SIGINT, then kills the process after this long: more than SPOT's 8 s to save.
    kill_timeout: 10_000,
    // After a crash, start again, waiting longer each time it keeps crashing.
    exp_backoff_restart_delay: 1_000,
    // Each log line with its time (`pm2 logs spot`).
    time: true,
  };
}

const apps = [spot("spot", 3000, "spot.env")];
if (existsSync(`${SPOT}/shared/spot-demo.env`)) apps.push(spot("spot-demo", 3001, "spot-demo.env"));

module.exports = { apps };
