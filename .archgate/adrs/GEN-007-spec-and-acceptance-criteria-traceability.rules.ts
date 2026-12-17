/// <reference path="../rules.d.ts" />

const ADR = "(ADR GEN-007)";
const PKG = "package.json";
// An EARS-era acceptance criterion: a list item that starts with a bold ID, e.g. `- **WQ-W1-1** …`.
const CRITERION_BULLET = /^\s*- \*\*[A-Z]{2,4}-[A-Z0-9]+-\d+\*\*/;

export default {
  rules: {
    "spec-check-wired": {
      description: "validate runs test:specs, which runs scripts/spec-check.ts",
      async check(ctx) {
        const scripts = (await ctx.readJSON(PKG)).scripts ?? {};
        if (!(scripts["validate"] ?? "").includes("test:specs")) {
          ctx.report.violation({
            message: `The validate script does not run test:specs, so an unproven or intent-less spec passes every gate ${ADR}.`,
            file: PKG,
            fix: 'Add "bun run test:specs" to validate, before "archgate check".',
          });
        }
        if (!(scripts["test:specs"] ?? "").includes("scripts/spec-check.ts")) {
          ctx.report.violation({
            message: `test:specs does not run scripts/spec-check.ts ${ADR}.`,
            file: PKG,
            fix: 'Set "test:specs": "bun scripts/spec-check.ts".',
          });
        }
      },
    },
    "features-in-specs-dir": {
      description: "Gherkin .feature files live only in specs/",
      async check(ctx) {
        const misplaced = (
          await Promise.all(
            ["src/**/*.feature", "docs/**/*.feature", "oracles/**/*.feature", "*.feature"].map(
              async (g) => ctx.glob(g),
            ),
          )
        ).flat();
        for (const file of misplaced) {
          ctx.report.violation({
            message: `${file} is outside specs/, so the spec check never reads it and its scenarios go unproven ${ADR}.`,
            file,
            fix: "Move it to specs/<area>/.",
          });
        }
      },
    },
    "no-criteria-in-plans": {
      description: "Exec plans do not list acceptance criteria; .feature files do",
      async check(ctx) {
        for (const match of await ctx.grepFiles(CRITERION_BULLET, "docs/exec-plans/**/*.md")) {
          ctx.report.violation({
            message: `An exec plan lists an acceptance criterion as a bullet. Behavior lives in Gherkin scenarios under specs/, where it is parsed and checked ${ADR}.`,
            file: match.file,
            line: match.line,
            fix: "Move it to the plan's .feature file as a Scenario tagged with the same ID.",
          });
        }
      },
    },
  },
} satisfies RuleSet;
