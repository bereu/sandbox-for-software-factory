/// <reference path="../rules.d.ts" />

const ORACLE_CONFIG = "vitest.oracle.config.ts";
const PINNED_PACKAGES = [
  "@tanstack/oracles",
  "@tanstack/eslint-plugin-oracles",
  "fast-check",
  "vitest",
];
const ORACLE_RULES = [
  "oracle/no-disabled",
  "oracle/no-unit-test",
  "oracle/oracle-property-only",
  "oracle/pure-model",
  "oracle/replayable-seed",
  "oracle/probe-form",
];
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
const ADR = "(ADR GEN-006)";
const PKG = "package.json";

export default {
  rules: {
    "oracle-files-in-oracles-dir": {
      description: "Oracle files live only in oracles/ and are never *.test.ts",
      async check(ctx) {
        const misplaced = (
          await Promise.all(
            ["src/**/*.oracle.ts", ".archgate/**/*.oracle.ts"].map(async (g) => ctx.glob(g)),
          )
        ).flat();
        for (const file of misplaced) {
          ctx.report.violation({
            message: `${file} is an oracle file outside oracles/. Oracle files run on Vitest only, and the main gate must not mix runners ${ADR}.`,
            file,
            fix: `Move it to oracles/${file.split("/").pop() ?? file}.`,
          });
        }
        for (const file of await ctx.glob("oracles/**/*.test.ts")) {
          ctx.report.violation({
            message: `${file} is a *.test.ts file in oracles/. Oracle files are named *.oracle.ts, and ordinary tests belong beside their source on bun test ${ADR}.`,
            file,
            fix: "Rename it to <unit>.oracle.ts, or move an ordinary test next to its source in src/.",
          });
        }
      },
    },
    "vitest-confined-to-oracles": {
      description:
        "Vitest is imported only from oracles/ and configured only by vitest.oracle.config.ts",
      async check(ctx) {
        const pattern = /from\s+["']vitest[/"']/;
        const matches = (
          await Promise.all(
            ["src/**/*.ts", ".archgate/**/*.ts"].map(async (g) => ctx.grepFiles(pattern, g)),
          )
        ).flat();
        for (const match of matches) {
          ctx.report.violation({
            message: `Vitest is imported outside oracles/. Every test outside the oracle lane runs on bun test ${ADR}.`,
            file: match.file,
            line: match.line,
            fix: 'Import from "bun:test" instead, or move an oracle to oracles/<unit>.oracle.ts.',
          });
        }
        for (const file of await ctx.glob("**/vitest.config.*")) {
          if (file.startsWith("node_modules/")) continue;
          ctx.report.violation({
            message: `${file} would let Vitest run tests outside the oracle lane ${ADR}.`,
            file,
            fix: `Delete it; ${ORACLE_CONFIG} is the only Vitest config.`,
          });
        }
      },
    },
    "oracle-lane-wired": {
      description: "validate runs test:oracles, which uses vitest.oracle.config.ts",
      async check(ctx) {
        const pkg = await ctx.readJSON(PKG);
        const scripts = pkg.scripts ?? {};
        if (!(scripts["validate"] ?? "").includes("test:oracles")) {
          ctx.report.violation({
            message: `The validate script does not run test:oracles, so a broken law reaches commit and CI unnoticed ${ADR}.`,
            file: PKG,
            fix: 'Add "bun run test:oracles" right after "bun run test" in validate.',
          });
        }
        if (!(scripts["test:oracles"] ?? "").includes(`--config ${ORACLE_CONFIG}`)) {
          ctx.report.violation({
            message: `test:oracles does not run Vitest with --config ${ORACLE_CONFIG} ${ADR}.`,
            file: PKG,
            fix: `Set "test:oracles": "vitest run --config ${ORACLE_CONFIG}".`,
          });
        }
      },
    },
    "oracle-packages-pinned": {
      description: "Oracle lane packages are pinned to exact versions",
      async check(ctx) {
        const pkg = await ctx.readJSON(PKG);
        for (const name of PINNED_PACKAGES) {
          const version = pkg.devDependencies?.[name];
          if (version === undefined || !EXACT_VERSION.test(version)) {
            ctx.report.violation({
              message: `${name} is ${version === undefined ? "missing from devDependencies" : `pinned with a range (${version})`}. Oracles is in preview, so an unreviewed upgrade can change laws or lint rules ${ADR}.`,
              file: PKG,
              fix: `Run \`bun add -d --exact ${name}@<version>\`.`,
            });
          }
        }
      },
    },
    "oracle-lint-rules-enabled": {
      description: "Every oracle/* lint rule is set to error in .oxlintrc.json",
      async check(ctx) {
        const config = await ctx.readFile(".oxlintrc.json");
        for (const rule of ORACLE_RULES.filter((r) => !config.includes(`"${r}": "error"`))) {
          ctx.report.violation({
            message: `${rule} is not enabled as "error" in .oxlintrc.json, so the shortcut it catches can make an oracle pass without enforcing its law ${ADR}.`,
            file: ".oxlintrc.json",
            fix: `Set "${rule}": "error" in the oracle override (oracles/**, or src/** for probe-form).`,
          });
        }
      },
    },
    "no-disable-in-oracle-lane": {
      description: "No lint disable in oracles/, and none naming an oracle/ rule in src/",
      async check(ctx) {
        const disable = /(?:eslint|oxlint)-disable/;
        const oracleDisable = /(?:eslint|oxlint)-disable.*oracle\//;
        const matches = (
          await Promise.all([
            ctx.grepFiles(disable, "oracles/**/*.ts"),
            ctx.grepFiles(oracleDisable, "src/**/*.ts"),
          ])
        ).flat();
        for (const match of matches) {
          ctx.report.violation({
            message: `A lint disable comment weakens the oracle lane; oracle rules exist to stop shortcuts that make a law pass without enforcing it ${ADR}.`,
            file: match.file,
            line: match.line,
            fix: "Remove the comment and fix the code the rule reports.",
          });
        }
      },
    },
  },
} satisfies RuleSet;
