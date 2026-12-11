/// <reference path="../rules.d.ts" />

const FETCH_HELPER = "src/lib/errors.ts";
const NON_RETRYABLE_SITE = "src/mastra/errors.ts";

function isTest(file: string): boolean {
  return file.endsWith(".test.ts");
}

export default {
  rules: {
    "lib-throws-app-error": {
      description: "src/lib throws AppError, never a plain Error",
      async check(ctx) {
        const matches = await ctx.grepFiles(/throw\s+new\s+Error\(/, "src/lib/**/*.ts");
        for (const match of matches.filter((m) => !isTest(m.file))) {
          ctx.report.violation({
            message:
              "src/lib throws a plain Error. Callers cannot tell whether it is worth retrying, so workflows either retry a permanent failure or give up on a transient one (ADR BE-002).",
            file: match.file,
            line: match.line,
            fix: 'Throw `new AppError("<kind>", "...")` from src/lib/errors.ts.',
          });
        }
      },
    },
    "lib-fetch-via-helper": {
      description: "src/lib calls HTTP through fetchOk in src/lib/errors.ts",
      async check(ctx) {
        const matches = await ctx.grepFiles(/\bfetch\(/, "src/lib/**/*.ts");
        for (const match of matches.filter((m) => !isTest(m.file) && m.file !== FETCH_HELPER)) {
          ctx.report.violation({
            message:
              "src/lib calls fetch directly. Without fetchOk the call has no timeout and its failures are not classified, so a hung upstream can stall a chat turn (ADR BE-002).",
            file: match.file,
            line: match.line,
            fix: `Use \`fetchOk(service, url)\` from ${FETCH_HELPER}.`,
          });
        }
      },
    },
    "non-retryable-single-site": {
      description: "MastraNonRetryableError is used only in src/mastra/errors.ts",
      async check(ctx) {
        const matches = await ctx.grepFiles(/MastraNonRetryableError/, "src/**/*.ts");
        for (const match of matches.filter((m) => m.file !== NON_RETRYABLE_SITE)) {
          ctx.report.violation({
            message:
              "MastraNonRetryableError is used outside src/mastra/errors.ts. Ad-hoc retry decisions drift from the AppError classification and break the one-layer retry budget (ADR BE-002).",
            file: match.file,
            line: match.line,
            fix: "Rethrow through `nonRetryable` from src/mastra/errors.ts.",
          });
        }
      },
    },
  },
} satisfies RuleSet;
