/**
 * Test integrity against the merge base: a change may not delete a test whose source
 * still exists, drop `expect(` calls from a test while changing source, or lower a
 * quality threshold. Runs in `bun run validate`, at Stop, on pre-push, and in CI.
 * A PR labelled `tests-reviewed` passes `--allow-fewer-expects` in CI.
 * (docs/exec-plans/active/dev-workflow-and-quality.md W4, ADR GEN-004)
 *
 * Usage: bun scripts/test-integrity.ts [--base origin/main] [--allow-fewer-expects]
 */
import { parseArgs } from "node:util";
import { cli, Repo, type RunResult } from "./repo";

const EXPECT = /\bexpect\(/g;
const TEST = /\.(?:test|oracle)\.ts$/;

/** Deleted test files whose source file still exists. */
export function deletedTests(deleted: string[], exists: (path: string) => boolean): string[] {
  return deleted
    .filter((p) => p.endsWith(".test.ts") && exists(p.replace(/\.test\.ts$/, ".ts")))
    .map((p) => `${p} was deleted but ${p.replace(/\.test\.ts$/, ".ts")} still exists`);
}

/** A test file that lost `expect(` calls. */
export function fewerExpects(path: string, before: string, after: string): string | undefined {
  const lost = (before.match(EXPECT)?.length ?? 0) - (after.match(EXPECT)?.length ?? 0);
  return lost > 0 ? `${path} lost ${lost} expect( call(s)` : undefined;
}

function coverageThresholds(bunfig: string): Record<string, number> {
  const block = /coverageThreshold\s*=\s*\{([^}]*)\}/.exec(bunfig)?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/(\w+)\s*=\s*([\d.]+)/g)].map(([, k = "", v = ""]) => [k, Number(v)]),
  );
}

/** Lowered `coverageThreshold` values in bunfig.toml. */
export function loweredCoverage(before: string, after: string): string[] {
  const now = coverageThresholds(after);
  return Object.entries(coverageThresholds(before))
    .filter(([key, value]) => (now[key] ?? 0) < value)
    .map(
      ([key, value]) =>
        `bunfig.toml coverageThreshold.${key} fell from ${value} to ${now[key] ?? "nothing"}`,
    );
}

function mutationBreak(config: string): number {
  if (config === "") return 0;
  const parsed: unknown = JSON.parse(config);
  if (typeof parsed !== "object" || parsed === null || !("thresholds" in parsed)) return 0;
  const { thresholds } = parsed;
  if (typeof thresholds !== "object" || thresholds === null || !("break" in thresholds)) return 0;
  return typeof thresholds.break === "number" ? thresholds.break : 0;
}

/** A lowered Stryker `thresholds.break`. */
export function loweredMutationBreak(before: string, after: string): string[] {
  const [was, now] = [mutationBreak(before), mutationBreak(after)];
  return now < was ? [`stryker.config.json thresholds.break fell from ${was} to ${now}`] : [];
}

function errorRules(oxlintrc: string): Set<string> {
  return new Set(
    [...oxlintrc.matchAll(/"([\w@/-]+)":\s*\[?"error"/g)].map(([, rule = ""]) => rule),
  );
}

/** Lint rules that were "error" and no longer are. */
export function weakenedLint(before: string, after: string): string[] {
  const now = errorRules(after);
  return [...errorRules(before)]
    .filter((rule) => !now.has(rule))
    .map((rule) => `.oxlintrc.json no longer sets ${rule} to "error"`);
}

const lines = (text: string): string[] => text.split("\n").filter((l) => l !== "");

async function findings(repo: Repo, base: string, allowFewerExpects: boolean): Promise<string[]> {
  const atBase = (path: string): string => repo.git(["show", `${base}:${path}`]);
  const deleted = lines(repo.git(["diff", "--name-only", "--diff-filter=D", base]));
  const modified = lines(repo.git(["diff", "--name-only", "--diff-filter=M", base]));
  const sourceChanged = modified.some((p) => p.endsWith(".ts") && !TEST.test(p));
  const tests = modified.filter((p) => TEST.test(p));
  const [testTexts, [bunfig = "", stryker = "", oxlintrc = ""], sources] = await Promise.all([
    Promise.all(tests.map(async (p) => repo.read(p))),
    Promise.all(
      ["bunfig.toml", "stryker.config.json", ".oxlintrc.json"].map(async (p) => repo.read(p)),
    ),
    Promise.all(deleted.map(async (p) => repo.read(p.replace(/\.test\.ts$/, ".ts")))),
  ]);
  const existing = new Set(
    deleted.filter((_, i) => (sources[i] ?? "") !== "").map((p) => p.replace(/\.test\.ts$/, ".ts")),
  );
  const expects =
    allowFewerExpects || !sourceChanged
      ? []
      : tests.map((p, i) => fewerExpects(p, atBase(p), testTexts[i] ?? ""));
  return [
    ...deletedTests(deleted, (p) => existing.has(p)),
    ...expects.filter((f): f is string => f !== undefined),
    ...loweredCoverage(atBase("bunfig.toml"), bunfig),
    ...loweredMutationBreak(atBase("stryker.config.json"), stryker),
    ...weakenedLint(atBase(".oxlintrc.json"), oxlintrc),
  ];
}

export async function run(argv: string[], cwd: string): Promise<RunResult> {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: "string", default: "origin/main" },
      "allow-fewer-expects": { type: "boolean", default: false },
    },
  });
  const repo = new Repo(cwd);
  const found = await findings(repo, repo.mergeBase(values.base), values["allow-fewer-expects"]);
  if (found.length === 0) return { code: 0, output: `test integrity ok vs ${values.base}\n` };
  return {
    code: 1,
    output: `Test integrity failed vs ${values.base}. Tests and thresholds are protected; restore them and fix the code instead (ADR GEN-004). A human can approve fewer assertions with the tests-reviewed PR label.\n${found.map((f) => `  ${f}`).join("\n")}\n`,
  };
}

if (import.meta.main) await cli(run);
