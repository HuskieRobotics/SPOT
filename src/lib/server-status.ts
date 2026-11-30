/**
 * The shape of what the settings page shows (#413), and the words both halves share. The server
 * fills it in (`src/server/status.ts`); this module has no Node imports, so the page can use it.
 */
import type { Finding } from "@/config/check/report";

/** The secrets SPOT reads from its environment, in the order the page lists them. */
export const SECRET_NAMES = ["MONGODB_URI", "SPOT_ADMIN_PASSWORD", "TBA_API_KEY"] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

/** Where a secret is set. Every recipe reads it from the environment as SPOT starts (R-32). */
export const SET_A_SECRET =
  "Secrets are set in the server's environment, which SPOT reads as it starts: restart SPOT after a change. On EC2: /srv/spot/shared/spot.env, then pm2 restart spot (deploy/aws/README.md, step 4). On Cloud Run: run deploy/gcp/deploy.sh again, which keeps them in Secret Manager. On your own computer: .env.local.";

/** ok; works, with something to know (warning); does not work (problem); or not set at all. */
export type CheckState = "ok" | "warning" | "problem" | "not set";

export interface Check {
  state: CheckState;
  /** What was found, in plain words. */
  detail: string;
  /** What to do about it, when there is something to do. */
  hint?: string;
}

export interface DatabaseCheck extends Check {
  /** The database's name, when it answered. */
  name?: string;
}

export interface SeasonCheck {
  /** `active` (the `config/` folder) or a kept season's folder name. */
  name: string;
  folder: string;
  errors: number;
  warnings: number;
  skipped: string[];
  findings: Finding[];
}

export interface ServerStatus {
  version: string;
  /** The running build (`.next/BUILD_ID`); null under `next dev`. */
  build: string | null;
  secrets: { name: SecretName; set: boolean }[];
  database: DatabaseCheck;
  tba: Check;
  /** The active season first, then the kept ones. */
  seasons: SeasonCheck[];
}
