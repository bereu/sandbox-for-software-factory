/// <reference path="../rules.d.ts" />

const TESTED_DIRS = ["src/lib/**/*.ts", "src/mastra/tools/*.ts", "src/mastra/workflows/*.ts"];
const COVERAGE_FLOOR = 0.9;
const SRC_TESTS = "src/**/*.test.ts";

export default {
  rules: {
    "sibling-test-exists": {
      description: "Every lib, tool, and workflow file has a co-located *.test.ts",
      async check(ctx) {
        const files = (await Promise.all(TESTED_DIRS.map(async (g) => ctx.glob(g)))).flat();
        const sources = files.filter((f) => !f.endsWith(".test.ts"));
        const tests = new Set(files.filter((f) => f.endsWith(".test.ts")));
        for (const file of sources) {
          const expected = file.replace(/\.ts$/, ".test.ts");
          if (!tests.has(expected)) {
            ctx.report.violation({
              message: `${file} has no co-located test.`,
              file,
              fix: `Create ${expected} (see ADR GEN-004 for the layer pattern).`,
            });
          }
        }
      },
    },
    "no-focused-or-skipped-tests": {
      description: "No .only, .skip, or .todo on test, it, or describe",
      async check(ctx) {
        const pattern = /\b(?:test|it|describe)\.(?:only|skip|todo)\b/;
        const matches = (
          await Promise.all(
            [SRC_TESTS, ".archgate/**/*.test.ts"].map(async (g) => ctx.grepFiles(pattern, g)),
          )
        ).flat();
        for (const match of matches) {
          ctx.report.violation({
            message: "Focused or skipped tests hide failures from the gate.",
            file: match.file,
            line: match.line,
            fix: "Remove .only/.skip/.todo; fix or delete the test instead.",
          });
        }
      },
    },
    "no-real-model-in-tests": {
      description: "Tests never give an Agent a string model ID",
      async check(ctx) {
        const matches = await ctx.grepFiles(/\bmodel:\s*["'`]/, SRC_TESTS);
        for (const match of matches) {
          ctx.report.violation({
            message: "A string model ID calls a real LLM; tests must be hermetic.",
            file: match.file,
            line: match.line,
            fix: 'Pass a mock AI SDK v2 model typed as ConstructorParameters<typeof Agent>[0]["model"].',
          });
        }
      },
    },
    "no-app-index-in-tests": {
      description: "Tests do not import the app Mastra instance",
      async check(ctx) {
        const matches = await ctx.grepFiles(/from\s+["']\.[^"']*\/(?:index|mastra)["']/, SRC_TESTS);
        for (const match of matches) {
          ctx.report.violation({
            message:
              "Importing src/mastra/index.ts connects to the real Postgres database and opens the DuckDB file.",
            file: match.file,
            line: match.line,
            fix: "Build a hermetic test Mastra with storage: new InMemoryStore() (ADR ARCH-001).",
          });
        }
      },
    },
    "coverage-floor": {
      description: `bunfig.toml coverageThreshold stays at or above ${COVERAGE_FLOOR}`,
      async check(ctx) {
        const bunfig = await ctx.readFile("bunfig.toml");
        for (const key of ["lines", "functions"]) {
          const value = new RegExp(
            `coverageThreshold\\s*=\\s*\\{[^}]*\\b${key}\\s*=\\s*([0-9.]+)`,
          ).exec(bunfig)?.[1];
          // Negated >= so a malformed value (NaN) fails instead of passing.
          if (value === undefined || !(Number(value) >= COVERAGE_FLOOR)) {
            ctx.report.violation({
              message: `coverageThreshold.${key} is ${value ?? "missing"}; the floor is ${COVERAGE_FLOOR}.`,
              file: "bunfig.toml",
              fix: `Set coverageThreshold.${key} >= ${COVERAGE_FLOOR}; thresholds only ratchet up (GEN-002).`,
            });
          }
        }
      },
    },
  },
} satisfies RuleSet;
