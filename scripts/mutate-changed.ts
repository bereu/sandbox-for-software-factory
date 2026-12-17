/**
 * Mutation testing on the source files a change touches (committed, uncommitted, and
 * untracked), against the merge base. Surviving mutants name assertions the tests lack.
 * The nightly CI job runs the full `bunx stryker run` instead.
 * (docs/exec-plans/active/dev-workflow-and-quality.md W5, ADR GEN-004)
 *
 * Usage: bun scripts/mutate-changed.ts [--base origin/main]
 */
import { parseArgs } from "node:util";
import { cli, Repo, type RunResult } from "./repo";

const MUTATED = /^src\/.+(?<!\.test)\.ts$/;
const EXCLUDED = new Set(["src/mastra/index.ts"]);

/** Changed source files Stryker should mutate, as stryker.config.json's `mutate` allows. */
export function mutationTargets(changed: string[]): string[] {
  return [...new Set(changed)].filter((p) => MUTATED.test(p) && !EXCLUDED.has(p)).toSorted();
}

/** `where` is a directory, or a Repo (tests pass one whose `exec` is faked). */
export async function run(argv: string[], where: string | Repo): Promise<RunResult> {
  const { values } = parseArgs({
    args: argv,
    options: { base: { type: "string", default: "origin/main" } },
  });
  const repo = typeof where === "string" ? new Repo(where) : where;
  const base = repo.mergeBase(values.base);
  const changed = [
    ...repo.git(["diff", "--name-only", "--diff-filter=AM", base]).split("\n"),
    ...repo.git(["ls-files", "--others", "--exclude-standard", "src"]).split("\n"),
  ];
  const targets = mutationTargets(changed);
  if (targets.length === 0) {
    return { code: 0, output: `no changed source files to mutate vs ${values.base}\n` };
  }
  const code = repo.exec(["bunx", "stryker", "run", "--mutate", targets.join(",")]);
  const verdict = code === 0 ? "passed" : "failed: surviving mutants above the break threshold";
  return {
    code,
    output: `mutation testing ${verdict} for ${targets.join(", ")} (report: reports/mutation/mutation.html)\n`,
  };
}

if (import.meta.main) await cli(run);
