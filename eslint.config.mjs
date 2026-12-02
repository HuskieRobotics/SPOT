import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// NF-9 (#444): jsx-a11y's recommended rules, beyond the few eslint-config-next turns on: names
// for controls, and nothing clickable that a keyboard can't reach. The plugin is the one
// eslint-config-next loads (tests/unit/dependencies.test.ts checks its rules run).
const jsxA11y = nextVitals.find((c) => c.plugins?.["jsx-a11y"])?.plugins["jsx-a11y"];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { files: ["**/*.tsx"], rules: jsxA11y.flatConfigs.recommended.rules },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // The legacy oracle harness (plain Node, CommonJS) and its fixtures; the TypeScript under
    // tools/ is linted like everything else.
    "tools/**/*.js",
    "tools/**/*.json",
    "config/v1/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
