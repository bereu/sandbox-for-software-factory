/// <reference path="../rules.d.ts" />

const CONFIG = ".oxlintrc.json";

const REQUIRED_LINT_GUARDS = [
  {
    pattern: /"archgate\/require-disable-reason"\s*:\s*"error"/,
    label: "archgate/require-disable-reason",
    why: "a suppression can hide a violation with no reviewable justification at all",
  },
  {
    pattern: /"unicorn\/no-abusive-eslint-disable"\s*:\s*"error"/,
    label: "unicorn/no-abusive-eslint-disable",
    why: "a bare disable comment can silence every rule at once instead of just the one intended",
  },
  {
    pattern: /"reportUnusedDisableDirectives"\s*:\s*"error"/,
    label: "options.reportUnusedDisableDirectives",
    why: "a suppression can outlive the problem it was written for, and nobody notices",
  },
];

const TS_SUPPRESSION = /@ts-(?:ignore|nocheck)\b/;

export default {
  rules: {
    "suppression-lint-enabled": {
      description: "Lint guards for disable comments stay enabled as errors",
      async check(ctx) {
        const config = await ctx.readFile(CONFIG);
        for (const guard of REQUIRED_LINT_GUARDS) {
          if (!guard.pattern.test(config)) {
            ctx.report.violation({
              message: `.oxlintrc.json no longer enables ${guard.label} as an error. Without it, ${guard.why} (ADR GEN-003).`,
              file: CONFIG,
              fix: `Set "${guard.label}": "error" back in .oxlintrc.json.`,
            });
          } else if (config.includes(`"${guard.label}": "off"`)) {
            ctx.report.violation({
              message: `An override in .oxlintrc.json turns ${guard.label} off. The top-level "error" no longer protects the files that override matches, so there ${guard.why} (ADR GEN-003).`,
              file: CONFIG,
              fix: `Remove "${guard.label}": "off" from the override; this guard has no approved exceptions.`,
            });
          }
        }
      },
    },
    "no-ts-suppressions": {
      description: "TypeScript ignore/nocheck suppression directives are forbidden",
      async check(ctx) {
        const [src, archgate] = await Promise.all([
          ctx.grepFiles(TS_SUPPRESSION, "src/**/*.ts"),
          ctx.grepFiles(TS_SUPPRESSION, ".archgate/**/*.ts"),
        ]);
        for (const match of [...src, ...archgate]) {
          ctx.report.violation({
            message:
              "TypeScript suppression directive found. It turns off type checking entirely for this line or (for the file-level form) the rest of the file, so a real type error here would never surface (ADR GEN-003).",
            file: match.file,
            line: match.line,
            fix: "Delete the directive and fix the underlying type, or parse the value with Zod if it's external/untyped data (see ADR BE-001).",
          });
        }
      },
    },
  },
} satisfies RuleSet;
