import type { NextConfig } from "next";
import { version } from "./package.json";

const nextConfig: NextConfig = {
  // The version the scouting client shows (SC-7) and records with each match (DV-1).
  env: { SPOT_VERSION: version },
  turbopack: {
    ignoreIssue: [
      // Since Next 16.4, reading a season's folder by name (CS-17) makes Turbopack trace the whole
      // project for the files a server bundle needs. That list matters only to an app copied out
      // of its folder (`output: "standalone"`); SPOT runs `next start` in the whole checkout.
      { path: "**/src/config/load.ts", title: /Dynamic filesystem access/ },
    ],
  },
};

export default nextConfig;
