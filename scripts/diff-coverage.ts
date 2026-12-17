/**
 * Diff coverage: the share of changed, executable lines in src/ that tests ran.
 * Reads coverage/lcov.info (bunfig.toml writes it on every `bun run test`) and the
 * diff against the merge base, uncommitted and untracked files included, so the
 * same gate runs locally, at Stop, and in CI (docs/exec-plans/active/dev-workflow-and-quality.md W3).
 *
 * Usage: bun scripts/diff-coverage.ts [--base origin/main] [--min 90] [--lcov coverage/lcov.info]
 */
import { parseArgs } from "node:util";
import { cli, Repo, type RunResult } from "./repo";

type LineHits = Map<number, number>;
export type Coverage = Map<string, LineHits>;
export type ChangedLines = Map<string, Set<number>>;

export interface DiffCoverageResult {
  executable: number;
  covered: number;
  percent: number;
  /** `file:line` of changed executable lines no test ran. */
  uncovered: string[];
  /** Changed files no test loaded, such as src/mastra/index.ts (GEN-004 forbids importing it); not counted. */
  unloaded: string[];
}

const SOURCE = /^src\/.+(?<!\.test)\.ts$/;

/** lcov `SF:`/`DA:line,hits` records, by file. */
export function parseLcov(text: string): Coverage {
  const coverage: Coverage = new Map();
  let current: LineHits | undefined;
  for (const line of text.split("\n")) {
    if (line.startsWith("SF:")) {
      current = new Map();
      coverage.set(line.slice(3).trim(), current);
    } else if (line.startsWith("DA:") && current !== undefined) {
      const [lineNumber = "", hits = ""] = line.slice(3).split(",");
      current.set(Number(lineNumber), Number(hits));
    }
  }
  return coverage;
}

/** The new-side line range of a `@@ -a,b +c,d @@` hunk header. */
function hunkLines(header: string): number[] {
  const [startText = "", countText = "1"] = (header.split(" ")[2] ?? "").slice(1).split(",");
  const start = Number(startText);
  return Array.from({ length: Number(countText) }, (_, i) => start + i);
}

/** Added or modified line numbers per new-side file, from `git diff -U0` output. */
export function parseDiff(text: string): ChangedLines {
  const changed: ChangedLines = new Map();
  let lines: Set<number> | undefined;
  for (const line of text.split("\n")) {
    if (line.startsWith("+++ ")) {
      const path = line.slice(4).replace(/^b\//, "");
      lines = SOURCE.test(path) ? new Set() : undefined;
      if (lines) changed.set(path, lines);
    } else if (line.startsWith("@@ ") && lines) {
      for (const n of hunkLines(line)) lines.add(n);
    }
  }
  return changed;
}

/** Changed executable lines, and which of them tests ran. */
export function evaluate(changed: ChangedLines, coverage: Coverage): DiffCoverageResult {
  const unloaded = [...changed.keys()].filter((file) => !coverage.has(file));
  const executable = [...changed].flatMap(([file, lines]) => {
    const hits = coverage.get(file) ?? new Map<number, number>();
    return [...lines]
      .toSorted((a, b) => a - b)
      .filter((n) => hits.has(n))
      .map((n) => ({ at: `${file}:${n}`, ran: (hits.get(n) ?? 0) > 0 }));
  });
  const covered = executable.filter((l) => l.ran).length;
  const percent = executable.length === 0 ? 100 : (covered / executable.length) * 100;
  const uncovered = executable.filter((l) => !l.ran).map((l) => l.at);
  return { executable: executable.length, covered, percent, uncovered, unloaded };
}

/** A source file not yet tracked counts as wholly changed. */
async function untracked(repo: Repo): Promise<ChangedLines> {
  const paths = repo
    .git(["ls-files", "--others", "--exclude-standard", "src"])
    .split("\n")
    .filter((path) => SOURCE.test(path));
  const texts = await Promise.all(paths.map(async (path) => repo.read(path)));
  return new Map(
    paths.map((path, i) => {
      const count = (texts[i] ?? "").split("\n").length;
      return [path, new Set(Array.from({ length: count }, (_, n) => n + 1))];
    }),
  );
}

export async function run(argv: string[], cwd: string): Promise<RunResult> {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: "string", default: "origin/main" },
      min: { type: "string", default: "90" },
      lcov: { type: "string", default: "coverage/lcov.info" },
    },
  });
  const repo = new Repo(cwd);
  const mergeBase = repo.mergeBase(values.base);
  const changed = parseDiff(repo.git(["diff", "-U0", "--no-color", mergeBase, "--", "src"]));
  for (const [file, lines] of await untracked(repo)) changed.set(file, lines);
  const result = evaluate(changed, parseLcov(await repo.read(values.lcov)));
  const min = Number(values.min);
  const summary = `diff coverage ${result.percent.toFixed(1)}% (${result.covered}/${result.executable} changed lines) vs ${values.base}, minimum ${min}%`;
  const note =
    result.unloaded.length === 0
      ? ""
      : `\nNot loaded by any test (not counted): ${result.unloaded.join(", ")}`;
  if (result.percent >= min) return { code: 0, output: `${summary}${note}\n` };
  return {
    code: 1,
    output: `${summary}\nNo test runs these changed lines. Add a test that executes and asserts them (ADR GEN-004):\n${result.uncovered.map((u) => `  ${u}`).join("\n")}${note}\n`,
  };
}

if (import.meta.main) await cli(run);
