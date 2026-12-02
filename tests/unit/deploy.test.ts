/**
 * Deploying SPOT (#412, #415; deploy/aws/README.md, deploy/gcp/README.md, ADR 0001, ADR 0002,
 * AR-21, DV-15): the files the EC2 recipe installs keep the settings SPOT depends on, with the
 * public demo beside SPOT when its secrets are there (#440), the Cloud Run script asks for and
 * deploys what it should, the server stops cleanly, the health check says what it finds, and
 * `npm run deploy:check` tells a good proxy from a bad one.
 */
import { spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import * as health from "@/app/api/health/route";
import * as streamCheck from "@/app/api/scouter/stream/check/route";
import * as session from "@/app/api/admin/session/route";
import { HEARTBEAT_MS } from "@/sessions/hub";
import { MAX_SUBMISSIONS } from "@/submissions/submission";
import { checkServer } from "@/deploy/check";
import { installShutdown, SHUTDOWN_TIMEOUT_MS, stopRuntime } from "@/server/shutdown";
import { startMongo, type TestMongo } from "../support/mongo";

const root = process.cwd();
const aws = (...p: string[]) => join(root, "deploy", "aws", ...p);
const store = globalThis as typeof globalThis & {
  __spotRuntime?: Promise<{ shutdown(): Promise<void> }>;
  __spotMongo?: unknown;
};

// --------------------------------------------------------------------- the recipe's files

describe("ADR 0002, AR-21, AR-24: pm2's settings", () => {
  const { apps } = createRequire(import.meta.url)(aws("ecosystem.config.cjs")) as {
    apps: Record<string, unknown>[];
  };
  const app = apps[0];

  it("one process, never a cluster, which owns the registry (AR-21)", () => {
    expect(apps).toHaveLength(1);
    expect(app).toMatchObject({ name: "spot", exec_mode: "fork", instances: 1 });
  });

  it("DV-15: SPOT handles the stop signal, and pm2 waits longer than SPOT takes to save", () => {
    expect(app.env).toMatchObject({ NODE_ENV: "production", NEXT_MANUAL_SIG_HANDLE: "true" });
    expect(app.kill_timeout).toBeGreaterThan(SHUTDOWN_TIMEOUT_MS);
  });

  it("ADR 0003: secrets from a file outside the releases; only nginx can reach SPOT", () => {
    expect(app.node_args).toBe("--env-file=/srv/spot/shared/spot.env");
    expect(app.cwd).toBe("/srv/spot/current");
    expect(app.args).toBe("start --hostname 127.0.0.1 --port 3000");
  });

  it("#463, ADR 0003: the secrets come from that file only, never the terminal that starts SPOT", () => {
    const filtered = (name: string) => (app.filter_env as string[]).some((p) => name.startsWith(p));
    // Every secret .env.example names (PORT is not one: pm2's args set the port), the demo's
    // switch, and the TBA address the tests use.
    const secrets = [...readFileSync(join(root, ".env.example"), "utf8").matchAll(/^([A-Z_]+)=/gm)]
      .map((m) => m[1])
      .filter((name) => name !== "PORT");
    expect(secrets).toEqual(["MONGODB_URI", "SPOT_ADMIN_PASSWORD", "TBA_API_KEY"]);
    for (const name of [...secrets, "SPOT_DEMO", "TBA_API_URL"])
      expect(filtered(name), name).toBe(true);
    // What pm2's settings set themselves still reaches SPOT.
    for (const name of Object.keys(app.env as object)) expect(filtered(name), name).toBe(false);
  });
});

/** pm2's apps as `pm2 start` reads them on a machine whose SPOT_HOME has these shared files. */
function appsWith(shared: string[]): { home: string; apps: Record<string, unknown>[] } {
  const home = mkdtempSync(join(tmpdir(), "spot-home-"));
  mkdirSync(join(home, "shared"));
  for (const file of shared) writeFileSync(join(home, "shared", file), "");
  const require = createRequire(import.meta.url);
  const path = aws("ecosystem.config.cjs");
  const before = process.env.SPOT_HOME;
  process.env.SPOT_HOME = home;
  delete require.cache[require.resolve(path)];
  try {
    return { home, apps: (require(path) as { apps: Record<string, unknown>[] }).apps };
  } finally {
    if (before === undefined) delete process.env.SPOT_HOME;
    else process.env.SPOT_HOME = before;
    delete require.cache[require.resolve(path)];
  }
}

describe("#440, DM-MODE-3, DM-MODE-4: the public demo beside SPOT", () => {
  it("runs only when its secrets are there", () => {
    expect(appsWith(["spot.env"]).apps.map((a) => a.name)).toEqual(["spot"]);
    expect(appsWith(["spot.env", "spot-demo.env"]).apps.map((a) => a.name)).toEqual([
      "spot",
      "spot-demo",
    ]);
  });

  it("from the same release, on its own port, with its own secrets; otherwise as SPOT runs", () => {
    const { home, apps } = appsWith(["spot.env", "spot-demo.env"]);
    const [spot, demo] = apps;
    expect(demo).toMatchObject({
      cwd: `${home}/current`,
      args: "start --hostname 127.0.0.1 --port 3001",
      node_args: `--env-file=${home}/shared/spot-demo.env`,
    });
    expect(spot).toMatchObject({ node_args: `--env-file=${home}/shared/spot.env` });
    const own = ["name", "args", "node_args"];
    const rest = (app: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(app).filter(([key]) => !own.includes(key)));
    expect(rest(demo)).toEqual(rest(spot));
  });

  it("update.sh and rollback.sh stop both before starting the release, so the demo never runs an older one", () => {
    for (const script of ["update.sh", "rollback.sh"]) {
      const text = readFileSync(aws(script), "utf8");
      expect(text).toMatch(/^\s*pm2 delete spot >\/dev\/null 2>&1 \|\| true$/m);
      expect(text).toMatch(/^\s*pm2 delete spot-demo >\/dev\/null 2>&1 \|\| true$/m);
    }
  });

  it("update.sh checks each on the port pm2 gives it, and never goes back for the demo alone", () => {
    const text = readFileSync(aws("update.sh"), "utf8");
    expect(text).toMatch(/^PORT=3000\b/m);
    expect(text).toMatch(/^DEMO_PORT=3001\b/m);
    const demo = text.slice(text.indexOf("if has_demo; then"), text.indexOf("\nelse\n"));
    expect(demo).toContain('wait_for "$build" "$DEMO_PORT"');
    expect(demo).not.toMatch(/switch_to|exit 1/);
  });

  it("its nginx site is SPOT's with the demo's name, upstream and port, so both can be on", () => {
    const lines = (file: string) =>
      readFileSync(aws("nginx", file), "utf8")
        .replace(/#.*$/gm, "")
        .split("\n")
        .map((l) => l.trimEnd())
        .filter((l) => l.trim() !== "");
    const demo = lines("spot-demo.conf");
    expect(demo).toContain("upstream spot_demo {");
    expect(demo).toContain("    server 127.0.0.1:3001;");
    expect(
      demo.map((l) =>
        l
          .replaceAll("demo.example.org", "spot.example.org")
          .replaceAll("spot_demo", "spot")
          .replace("127.0.0.1:3001", "127.0.0.1:3000"),
      ),
    ).toEqual(lines("spot.conf"));
  });
});

for (const site of ["spot.conf", "spot-demo.conf"])
  describe(`ADR 0001, SEC-4a: nginx's settings (${site})`, () => {
    const conf = readFileSync(aws("nginx", site), "utf8").replace(/#.*$/gm, "");
    const block = (start: string) => {
      const at = conf.indexOf(start);
      let depth = 0;
      for (let i = conf.indexOf("{", at); i < conf.length; i++) {
        if (conf[i] === "{") depth++;
        if (conf[i] === "}" && --depth === 0) return conf.slice(at, i);
      }
      throw new Error(`no ${start}`);
    };

    it("the scouters' streams are unbuffered, and outlast the heartbeat many times over", () => {
      const stream = block("location /api/scouter/stream");
      expect(stream).toMatch(/proxy_buffering off;/);
      expect(stream).toMatch(/proxy_read_timeout 1h;/);
      expect(60 * 60 * 1000).toBeGreaterThan(10 * HEARTBEAT_MS);
    });

    it("every location sends X-Forwarded-Proto: none sets headers of its own, which would drop it", () => {
      expect(conf).toMatch(/proxy_set_header X-Forwarded-Proto \$scheme;/);
      for (const m of conf.matchAll(/location [^{]+\{[^}]*\}/g))
        expect(m[0]).not.toMatch(/proxy_set_header/);
    });

    it("HTTP goes to HTTPS, except certbot's renewal checks; a full batch of records fits", () => {
      const http = conf.slice(conf.lastIndexOf("server {", conf.indexOf("listen 80;")));
      const port80 = block(http.slice(0, http.indexOf("{") + 1));
      expect(port80).toMatch(/return 301 https:\/\/\$host\$request_uri;/);
      expect(port80).toMatch(/\.well-known\/acme-challenge/);
      expect(conf).toMatch(/client_max_body_size 5m;/);
      expect(MAX_SUBMISSIONS).toBe(50); // 5 MB is 100 KB a record
    });
  });

describe("the recipe's scripts", () => {
  for (const script of [
    aws("update.sh"),
    aws("rollback.sh"),
    aws("backup.sh"),
    join(root, "deploy", "gcp", "deploy.sh"),
  ])
    it(`${script.slice(root.length + 1)} is executable, valid bash, and stops at the first error`, () => {
      accessSync(script, constants.X_OK);
      expect(spawnSync("bash", ["-n", script]).status).toBe(0);
      expect(readFileSync(script, "utf8")).toMatch(/^set -euo pipefail$/m);
    });

  it("the recipe's commands exist", () => {
    const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
    expect(scripts["deploy:check"]).toBe("tsx scripts/check-deploy.ts");
    const readme = readFileSync(aws("README.md"), "utf8");
    for (const m of readme.matchAll(/\/srv\/spot\/repo\/(deploy\/aws\/[\w./-]+)/g))
      accessSync(join(root, m[1]));
  });
});

// --------------------------------------------------------------------- the Cloud Run script

/**
 * `gcloud` and `curl` as the Cloud Run script sees them, in a folder that comes first on PATH: each
 * call is logged, and secrets are kept in files, version by version.
 */
function fakeCloud() {
  const dir = mkdtempSync(join(tmpdir(), "spot-gcloud-"));
  const fake = (name: string, body: string) => {
    writeFileSync(
      join(dir, name),
      `#!/usr/bin/env bash\necho "${name} $*" >> "$FAKE/log"\n${body}`,
    );
    chmodSync(join(dir, name), 0o755);
  };
  fake(
    "gcloud",
    String.raw`case "$1 $2" in
"config get-value") [ "$3" = project ] && echo team-project ;;
"config set" | "services enable" | "iam service-accounts" | "run deploy") ;;
"projects add-iam-policy-binding" | "secrets add-iam-policy-binding") ;;
"projects describe") echo 123456 ;;
"secrets describe") [ -f "$FAKE/secret-$3" ] ;;
"secrets create") touch "$FAKE/secret-$3" ;;
"secrets versions")
  case "$3" in
  list) [ -f "$FAKE/secret-$4" ] && cat "$FAKE/versions-$4" 2>/dev/null ;;
  add)
    n=$(($(cat "$FAKE/count-$4" 2>/dev/null || echo 0) + 1))
    echo "$n" >"$FAKE/count-$4"
    cat >"$FAKE/value-$4-$n"
    echo "$n" >>"$FAKE/versions-$4"
    echo "$n"
    ;;
  destroy)
    name="${"${5#--secret=}"}"
    grep -vx "$4" "$FAKE/versions-$name" >"$FAKE/keep" || true
    mv "$FAKE/keep" "$FAKE/versions-$name"
    ;;
  esac
  ;;
"run services") echo https://spot-team.a.run.app ;;
*) echo "unexpected gcloud $*" >&2; exit 2 ;;
esac`,
  );
  fake("curl", 'cat "$FAKE/health"');
  writeFileSync(join(dir, "health"), '{"status":"ok","database":"ok","build":"b1"}');
  const run = (answers: string[]) => {
    const r = spawnSync("bash", [join(root, "deploy", "gcp", "deploy.sh")], {
      input: answers.map((a) => `${a}\n`).join(""),
      env: { NODE_ENV: "test", PATH: `${dir}:${process.env.PATH}`, FAKE: dir, HOME: dir },
      encoding: "utf8",
    });
    return {
      ...r,
      log: existsSync(join(dir, "log")) ? readFileSync(join(dir, "log"), "utf8") : "",
    };
  };
  const value = (secret: string, version: number) =>
    readFileSync(join(dir, `value-${secret}-${version}`), "utf8");
  const versions = (secret: string) =>
    readFileSync(join(dir, `versions-${secret}`), "utf8")
      .trim()
      .split("\n");
  return { dir, run, value, versions };
}

const URI = "mongodb+srv://scout:long-password@cluster0.ab1cd.mongodb.net/spot?retryWrites=true";

describe("#415, ADR 0002, AR-21, AR-24: the Cloud Run script", () => {
  it("asks for the secrets, keeps them in Secret Manager, and deploys one instance from source", () => {
    const cloud = fakeCloud();
    const r = cloud.run([
      "", // the region: us-central1
      "y",
      "mongodb+srv://scout:long-password@cluster0.ab1cd.mongodb.net/?retryWrites=true", // no database
      URI,
      "correct horse battery",
      "0123456789abcdef0123456789abcdef",
    ]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toMatch(/It names no database/);
    // Each secret's value went in by stdin, exactly, never on a command line.
    expect(cloud.value("spot-mongodb-uri", 1)).toBe(URI);
    expect(cloud.value("spot-admin-password", 1)).toBe("correct horse battery");
    for (const secret of [URI, "correct horse battery", "0123456789abcdef"])
      expect(r.log).not.toContain(secret);
    expect(r.log).toMatch(/services enable .*secretmanager\.googleapis\.com/);
    expect(r.log).toMatch(
      /--member=serviceAccount:123456-compute@developer\.gserviceaccount\.com --role=roles\/run\.builder/,
    );
    for (const secret of ["spot-mongodb-uri", "spot-admin-password", "spot-tba-api-key"])
      expect(r.log).toContain(
        `secrets add-iam-policy-binding ${secret} --member=serviceAccount:123456-compute@developer.gserviceaccount.com --role=roles/secretmanager.secretAccessor`,
      );

    const deploy = r.log.split("\n").find((l) => l.startsWith("gcloud run deploy"))!;
    expect(deploy).toMatch(/^gcloud run deploy spot --source \. --region us-central1 /);
    for (const flag of [
      "--max-instances 1", // AR-21: one process owns the registry
      "--timeout 3600", // ADR 0001: a stream lasts up to an hour, then reconnects
      "--concurrency 1000", // every signed-in phone holds a stream open
      "--allow-unauthenticated",
      "--set-env-vars NODE_ENV=production,NEXT_MANUAL_SIG_HANDLE=true", // DV-15
      "--set-secrets MONGODB_URI=spot-mongodb-uri:latest,SPOT_ADMIN_PASSWORD=spot-admin-password:latest,TBA_API_KEY=spot-tba-api-key:latest",
      `--set-build-env-vars GOOGLE_NODEJS_VERSION=${readFileSync(join(root, ".nvmrc"), "utf8").trim()}.x.x,MONGOMS_DISABLE_POSTINSTALL=1`,
    ])
      expect(deploy).toContain(flag);
    expect(r.log).toContain("curl -sS --max-time 15 https://spot-team.a.run.app/api/health");
    expect(r.stdout).toMatch(/SPOT is running at https:\/\/spot-team\.a\.run\.app/);
    expect(r.stdout).toContain("npm run deploy:check -- https://spot-team.a.run.app");
  });

  it("on an update, Enter keeps a secret; a new one replaces the old version, which is destroyed", () => {
    const cloud = fakeCloud();
    const first = ["", "y", URI, "correct horse battery", "0123456789abcdef0123456789abcdef"];
    expect(cloud.run(first).status).toBe(0);
    const r = cloud.run(["", "y", "", "", "fedcba9876543210fedcba9876543210"]);
    expect(r.status, r.stderr).toBe(0);
    expect(cloud.versions("spot-mongodb-uri")).toEqual(["1"]);
    expect(cloud.versions("spot-tba-api-key")).toEqual(["2"]);
    expect(cloud.value("spot-tba-api-key", 2)).toBe("fedcba9876543210fedcba9876543210");
    expect(r.log).toContain("gcloud secrets versions destroy 1 --secret=spot-tba-api-key --quiet");
  });

  it("refuses a weak password and a placeholder; changes nothing when not confirmed or not answered", () => {
    const cloud = fakeCloud();
    const r = cloud.run([
      "",
      "y",
      "mongodb+srv://<db_username>:<db_password>@cluster0.ab1cd.mongodb.net/spot",
      URI,
      "short",
      "correct horse battery",
      "0123456789abcdef0123456789abcdef",
    ]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toMatch(/still has a placeholder/);
    expect(r.stderr).toMatch(/at least 8 characters/);

    const no = fakeCloud().run(["", "n"]);
    expect(no.status).toBe(1);
    expect(no.stderr).toMatch(/Nothing was changed/);
    expect(no.log).not.toMatch(/services enable|run deploy/);
    const silent = fakeCloud().run(["", "y"]); // input ends before the first secret
    expect(silent.status).toBe(1);
    expect(silent.log).not.toMatch(/run deploy/);
  });

  it("says when the database does not answer, and where to look", () => {
    const cloud = fakeCloud();
    writeFileSync(join(cloud.dir, "health"), '{"status":"unavailable","database":"unreachable"}');
    const r = cloud.run([
      "",
      "y",
      URI,
      "correct horse battery",
      "0123456789abcdef0123456789abcdef",
    ]);
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/its database does not.*\n.*When the database does not answer/);
  });

  it("uploads what the build needs, never the secrets or the test data", () => {
    const ignore = readFileSync(join(root, ".gcloudignore"), "utf8");
    expect(ignore).toMatch(/^#!include:\.gitignore$/m); // .env files and config/config.json
    for (const line of ["config/config.json", "tests/", "tools/", "docs/", "scripts/"])
      expect(ignore.split("\n")).toContain(line);
    for (const kept of ["src", "public", "config", "package.json"])
      expect(ignore).not.toMatch(new RegExp(`^/?${kept}/?$`, "m"));
    const readme = readFileSync(join(root, "deploy", "gcp", "README.md"), "utf8");
    expect(readme).toContain("./deploy/gcp/deploy.sh");
  });
});

// --------------------------------------------------------------------- stopping cleanly

describe("DV-15, #412: stopping saves the registry first", () => {
  const signals = () => {
    const proc = new EventEmitter();
    const exits: number[] = [];
    const lines: string[] = [];
    installShutdown({
      process: proc as unknown as NodeJS.Process,
      exit: (code) => void exits.push(code),
      log: (line) => void lines.push(line),
      timeoutMs: 50,
    });
    return { proc, exits, lines };
  };
  const settle = () => new Promise((r) => setTimeout(r, 80));

  afterAll(() => {
    delete store.__spotRuntime;
  });

  it("on SIGINT or SIGTERM, saves, then exits; a second signal changes nothing", async () => {
    const order: string[] = [];
    store.__spotRuntime = Promise.resolve({ shutdown: async () => void order.push("saved") });
    const { proc, exits, lines } = signals();
    proc.emit("SIGINT");
    proc.emit("SIGTERM");
    await settle();
    expect(order).toEqual(["saved"]);
    expect(exits).toEqual([0]);
    expect(lines.at(-1)).toBe("SPOT stopped: the registry is saved.");
  });

  it("exits anyway when the database does not answer in time, saying so", async () => {
    store.__spotRuntime = Promise.resolve({ shutdown: () => new Promise<void>(() => undefined) });
    const { proc, exits, lines } = signals();
    proc.emit("SIGTERM");
    await settle();
    expect(exits).toEqual([0]);
    expect(lines.at(-1)).toMatch(/gave up after 0.05 s/);
  });

  it("with no registry yet, has nothing to save", async () => {
    delete store.__spotRuntime;
    expect(await stopRuntime(10)).toMatch(/nothing to save/);
  });
});

// --------------------------------------------------------------------- the health check

describe("#412: the health check", () => {
  let mongo: TestMongo;
  const saved = { ...process.env };

  beforeAll(async () => {
    mongo = await startMongo("spot-deploy-test");
  }, 180_000);

  afterAll(async () => {
    delete store.__spotMongo;
    process.env = saved;
    await mongo?.stop();
  });

  const answer = async () => {
    const r = await health.GET();
    return { status: r.status, body: (await r.json()) as Record<string, unknown>, r };
  };

  it("says when MONGODB_URI is not set, or the database does not answer", async () => {
    delete store.__spotMongo;
    delete process.env.MONGODB_URI;
    expect(await answer()).toMatchObject({
      status: 503,
      body: { status: "unavailable", database: "not set" },
    });
    delete store.__spotMongo;
    process.env.MONGODB_URI = "mongodb://127.0.0.1:9/spot?serverSelectionTimeoutMS=200";
    expect(await answer()).toMatchObject({ status: 503, body: { database: "unreachable" } });
  });

  it("answers ok when the database answers, and is never cached", async () => {
    delete store.__spotMongo;
    process.env.MONGODB_URI = mongo.uri;
    const { status, body, r } = await answer();
    expect(status).toBe(200);
    expect(body).toEqual({ status: "ok", database: "ok", build: null }); // no build under tests
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
});

// --------------------------------------------------------------------- npm run deploy:check

const BASE = "https://spot.test";

/** A server in this process: the real routes behind a proxy that behaves as `proxy` says. */
function server(
  proxy: { buffered?: boolean; cutAfterMs?: number; redirect?: boolean; secure?: boolean } = {},
) {
  const fetchImpl = (async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(input);
    if (url.protocol === "http:")
      return proxy.redirect === false
        ? new Response("SPOT", { status: 200 })
        : new Response(null, { status: 301, headers: { location: `${BASE}${url.pathname}` } });
    // nginx tells SPOT how the request came: over HTTPS, unless the setting is missing.
    const request = new NextRequest(url, {
      method: init.method,
      body: init.body,
      headers: {
        ...(init.headers as Record<string, string>),
        "x-forwarded-proto": proxy.secure === false ? "http" : "https",
      },
    });
    if (url.pathname === "/api/health") return health.GET();
    if (url.pathname === "/api/admin/session")
      return init.method === "DELETE" ? session.DELETE(request) : session.POST(request);
    if (url.pathname !== "/api/scouter/stream/check") return new Response(null, { status: 404 });
    const response = streamCheck.GET(request);
    if (!proxy.buffered && !proxy.cutAfterMs) return response;
    // A buffering proxy passes the stream on only once it ends; a short timeout cuts it.
    const reader = response.body!.getReader();
    return new Response(
      new ReadableStream({
        async start(controller) {
          const started = Date.now();
          const chunks: Uint8Array[] = [];
          for (;;) {
            const { done, value } = await reader.read();
            if (done || (proxy.cutAfterMs && Date.now() - started > proxy.cutAfterMs)) break;
            if (proxy.buffered) chunks.push(value);
            else controller.enqueue(value);
          }
          for (const c of chunks) controller.enqueue(c);
          controller.close();
        },
      }),
      { headers: response.headers },
    );
  }) as typeof fetch;
  return fetchImpl;
}

describe("ADR 0001, SEC-4a: npm run deploy:check", () => {
  const saved = { ...process.env };
  const options = { streamSeconds: 1.5, streamEvery: 1, firstWithinMs: 400 };

  beforeAll(() => {
    process.env.SPOT_ADMIN_PASSWORD = "correct horse battery";
  });
  afterAll(() => {
    process.env = saved;
  });

  const results = async (proxy: Parameters<typeof server>[0], password?: string) =>
    Object.fromEntries(
      (await checkServer(BASE, { ...options, fetch: server(proxy), password })).map((r) => [
        r.name.split(" ")[0] === "a" ? "stream" : r.name.split(" ")[0],
        r,
      ]),
    );

  it("passes a server set up as the recipe says", async () => {
    const r = await results({}, "correct horse battery");
    expect(r.HTTP).toMatchObject({ ok: true, detail: `301 to ${BASE}/` });
    expect(r.stream).toMatchObject({ ok: true });
    expect(r.the).toMatchObject({ ok: true, detail: "Secure" });
  }, 10_000);

  it("fails a proxy that buffers streams, or cuts them off, saying what to change", async () => {
    expect((await results({ buffered: true })).stream).toMatchObject({
      ok: false,
      detail: expect.stringMatching(/buffers streams.*proxy_buffering off/),
    });
    expect((await results({ cutAfterMs: 600 })).stream).toMatchObject({
      ok: false,
      detail: expect.stringMatching(/cut off.*proxy_read_timeout/),
    });
  }, 10_000);

  it("fails no redirect to HTTPS and a cookie sent over HTTP; skips the cookie without a password", async () => {
    const r = await results({ redirect: false, secure: false }, "correct horse battery");
    expect(r.HTTP).toMatchObject({ ok: false });
    expect(r.the).toMatchObject({ ok: false, detail: expect.stringMatching(/X-Forwarded-Proto/) });
    expect((await results({})).the).toMatchObject({ ok: null });
  }, 10_000);
});

describe("ST-15, #449: backups on EC2", () => {
  it("the timer backs up every 15 minutes, catching up after the instance was off", () => {
    const timer = readFileSync(aws("systemd", "spot-backup.timer"), "utf8");
    expect(timer).toMatch(/^OnCalendar=\*:0\/15$/m);
    expect(timer).toMatch(/^Persistent=true$/m);
    expect(timer).toMatch(/^WantedBy=timers\.target$/m);
  });

  it("as the user that runs SPOT, with the current release's script", () => {
    const service = readFileSync(aws("systemd", "spot-backup.service"), "utf8");
    expect(service).toMatch(/^Type=oneshot$/m);
    expect(service).toMatch(/^User=ubuntu$/m);
    expect(service).toMatch(/^ExecStart=\/srv\/spot\/current\/deploy\/aws\/backup\.sh$/m);
  });

  it("which reads SPOT's own secrets and keeps the timer's backups in a folder of their own", () => {
    const script = readFileSync(aws("backup.sh"), "utf8");
    expect(script).toMatch(/--env-file="\$SPOT\/shared\/spot\.env"/);
    // #463: never a database a terminal exported, which Node would prefer to the file's.
    expect(script).toMatch(/^unset MONGODB_URI$/m);
    expect(script).toMatch(/scripts\/backup\.ts "\$SPOT\/backups" --rotate/);
    accessSync(join(root, "node_modules", "tsx", "dist", "cli.mjs"));
  });
});
