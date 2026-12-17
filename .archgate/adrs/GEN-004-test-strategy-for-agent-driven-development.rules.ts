/// <reference path="../rules.d.ts" />

const TESTED_DIRS = ["src/lib/**/*.ts", "src/mastra/tools/*.ts", "src/mastra/workflows/*.ts"];
const COVERAGE_FLOOR = 0.9;
// Measured 68.5 on 2026-12-17; raise it as the score rises, never lower it.
const MUTATION_FLOOR = 65;
const PKG = "package.json";
const CI = ".github/workflows/ci.yml";
const NIGHTLY = ".github/workflows/nightly.yml";
const SETTINGS = ".claude/settings.json";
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
    "quality-gates-wired": {
      description: "Diff coverage, test integrity, mutation, and the test-edit guard stay wired",
      async check(ctx) {
        const [pkg, ci, nightly, settings] = await Promise.all([
          ctx.readJSON(PKG),
          ctx.readFile(CI),
          ctx.readFile(NIGHTLY),
          ctx.readFile(SETTINGS),
        ]);
        const scripts = pkg.scripts ?? {};
        const validate = scripts["validate"] ?? "";
        const wiring: { file: string; wired: boolean; gate: string }[] = [
          {
            file: PKG,
            wired: validate.includes("test:diff-coverage"),
            gate: "validate runs test:diff-coverage",
          },
          {
            file: PKG,
            wired: validate.includes("test:integrity"),
            gate: "validate runs test:integrity",
          },
          {
            file: PKG,
            wired: (scripts["test"] ?? "").includes("--randomize"),
            gate: "test runs bun test --randomize",
          },
          {
            file: CI,
            wired: ci.includes("test:mutate:changed"),
            gate: "CI runs test:mutate:changed",
          },
          {
            file: NIGHTLY,
            wired: nightly.includes("test:mutate"),
            gate: "nightly runs test:mutate",
          },
          {
            file: SETTINGS,
            wired: settings.includes("scripts/guard-test-edits.ts"),
            gate: "the PreToolUse hook runs scripts/guard-test-edits.ts",
          },
        ];
        for (const { file, gate } of wiring.filter((w) => !w.wired)) {
          ctx.report.violation({
            message: `Missing quality gate: ${gate}. Without it a tautological, weakened, or untested change passes every check (ADR GEN-004).`,
            file,
            fix: `Restore it: ${gate}.`,
          });
        }
      },
    },
    "mutation-break-floor": {
      description: `stryker.config.json thresholds.break stays at or above ${MUTATION_FLOOR}`,
      async check(ctx) {
        const config = await ctx.readFile("stryker.config.json");
        const value = /"break"\s*:\s*([\d.]+)/.exec(config)?.[1];
        // Negated >= so a missing or malformed value fails instead of passing.
        if (value === undefined || !(Number(value) >= MUTATION_FLOOR)) {
          ctx.report.violation({
            message: `stryker.config.json thresholds.break is ${value ?? "missing"}; the floor is ${MUTATION_FLOOR}, so weaker tests would merge (ADR GEN-004).`,
            file: "stryker.config.json",
            fix: `Set thresholds.break >= ${MUTATION_FLOOR} and add tests that kill the surviving mutants; it only ratchets up.`,
          });
        }
      },
    },
  },
} satisfies RuleSet;
