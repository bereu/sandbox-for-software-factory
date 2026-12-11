/// <reference path="../rules.d.ts" />

const REQUIRED_STRICT_FLAGS = [
  "strict",
  "exactOptionalPropertyTypes",
  "noUncheckedIndexedAccess",
  "noImplicitReturns",
  "noImplicitOverride",
  "noPropertyAccessFromIndexSignature",
  "noUnusedLocals",
  "noUnusedParameters",
  "isolatedModules",
];

const GATE_STEPS = ["format:check", "typecheck", "lint", "knip", "run test", "archgate check"];

export default {
  rules: {
    "lint-errors-only": {
      description: ".oxlintrc.json uses only error/off severities",
      async check(ctx) {
        const matches = await ctx.grep(".oxlintrc.json", /"warn"/);
        for (const match of matches) {
          ctx.report.violation({
            message:
              '.oxlintrc.json sets a rule to "warn". Agents treat lint warnings as noise and don\'t act on them, so a "warn" rule is enforced in name only (ADR GEN-002).',
            file: match.file,
            line: match.line,
            fix: 'Change the severity to "error" if the rule matters, or "off" if it is not worth failing on.',
          });
        }
      },
    },
    "tsconfig-strict-flags": {
      description: "tsconfig.json enables every required strict flag",
      async check(ctx) {
        const tsconfig = await ctx.readFile("tsconfig.json");
        for (const flag of REQUIRED_STRICT_FLAGS) {
          if (!new RegExp(`"${flag}"\\s*:\\s*true`).test(tsconfig)) {
            ctx.report.violation({
              message: `tsconfig.json does not set "${flag}": true. Without every required strict flag, a category of bug (unchecked undefined, unsound assignment, dead code) that tsc could catch at compile time instead surfaces at runtime (ADR GEN-002).`,
              file: "tsconfig.json",
              fix: `Add "${flag}": true to compilerOptions and fix the type errors it surfaces — don't weaken the flag to pass.`,
            });
          }
        }
      },
    },
    "validate-gate-complete": {
      description: "The validate script runs every gate step",
      async check(ctx) {
        const pkg = await ctx.readJSON("package.json");
        const validate = pkg.scripts?.["validate"] ?? "";
        for (const step of GATE_STEPS) {
          if (!validate.includes(step)) {
            ctx.report.violation({
              message: `package.json "validate" script is missing the "${step}" step. A gate that skips a step lets that whole category of problem (formatting, types, lint, dead code, tests, or ADR rules) reach commit, push, and CI unchecked (ADR GEN-002).`,
              file: "package.json",
              fix: `Restore "${step}" in the validate script, keeping the fail-fast order: format:check → typecheck → lint → knip → test → archgate check.`,
            });
          }
        }
      },
    },
  },
} satisfies RuleSet;
