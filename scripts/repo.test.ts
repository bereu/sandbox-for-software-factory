import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run as diffCoverage } from "./diff-coverage";
import { decide, run as guard } from "./guard-test-edits";
import { mutationTargets, run as mutateChanged } from "./mutate-changed";
import { cli, Repo } from "./repo";
import { run as testIntegrity } from "./test-integrity";

// The scripts' CLI glue, run in-process against a throwaway git repository.
let repo = "";
const BASE = ["--base", "main"];
const SOURCE = "src/lib/a.ts";
const TEST = "src/lib/a.test.ts";
const LCOV = "coverage/lcov.info";

function write(path: string, text: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
}

function git(...args: string[]): void {
  Bun.spawnSync(["git", "-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: repo });
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "quality-scripts-"));
  git("init", "-q", "-b", "main");
  write(SOURCE, "export const a = 1;\n");
  write(TEST, "expect(a).toBe(1);\nexpect(a).toBe(1);\n");
  write("bunfig.toml", "coverageThreshold = { lines = 0.9 }\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("test:integrity", () => {
  test("WQ-W4-1: passes a clean tree and fails when a test of a live source is deleted", async () => {
    expect((await testIntegrity(BASE, repo)).code).toBe(0);
    unlinkSync(join(repo, TEST));
    const result = await testIntegrity(BASE, repo);
    expect(result.code).toBe(1);
    expect(result.output).toContain(`${TEST} was deleted but ${SOURCE} still exists`);
  });

  test("WQ-W4-2: fewer expect( calls with a source change fail unless a human allows it", async () => {
    write(SOURCE, "export const a = 2;\n");
    write(TEST, "expect(a).toBe(2);\n");
    expect((await testIntegrity(BASE, repo)).output).toContain(`${TEST} lost 1 expect( call(s)`);
    expect((await testIntegrity([...BASE, "--allow-fewer-expects"], repo)).code).toBe(0);
  });

  test("WQ-W4-3: a lowered coverage threshold fails", async () => {
    write("bunfig.toml", "coverageThreshold = { lines = 0.5 }\n");
    expect((await testIntegrity(BASE, repo)).output).toContain("fell from 0.9 to 0.5");
  });

  test("an unknown base branch is an error, not a pass", async () => {
    await expect(testIntegrity(["--base", "nope"], repo)).rejects.toThrow(
      "git merge-base nope HEAD failed",
    );
  });
});

describe("test:diff-coverage", () => {
  test("WQ-W3-1: an untested changed line fails and is named; a covered one passes", async () => {
    write(SOURCE, "export const a = 1;\nexport const b = 2;\n");
    write(LCOV, `SF:${SOURCE}\nDA:1,1\nDA:2,0\nend_of_record\n`);
    const failed = await diffCoverage(BASE, repo);
    expect(failed.code).toBe(1);
    expect(failed.output).toContain(`${SOURCE}:2`);
    write(LCOV, `SF:${SOURCE}\nDA:1,1\nDA:2,3\nend_of_record\n`);
    expect((await diffCoverage(BASE, repo)).code).toBe(0);
  });

  test("WQ-W3-2: an untracked source file counts as wholly changed", async () => {
    write("src/lib/new.ts", "export const n = 1;\n");
    write(LCOV, "SF:src/lib/new.ts\nDA:1,0\nend_of_record\n");
    expect((await diffCoverage(BASE, repo)).output).toContain("src/lib/new.ts:1");
    write(LCOV, "SF:src/lib/other.ts\nDA:1,1\nend_of_record\n");
    expect((await diffCoverage(BASE, repo)).output).toContain("Not loaded by any test");
  });
});

describe("guard-test-edits hook", () => {
  test("WQ-W4-4: blocks a Write that drops an assertion from an existing test file", async () => {
    const payload = {
      tool_name: "Write",
      tool_input: { file_path: join(repo, TEST), content: "" },
    };
    const result = await decide(JSON.stringify(payload));
    expect(result.code).toBe(2);
    expect(result.output).toContain("removes 2 expect( call(s)");
    const harmless = {
      tool_name: "Write",
      tool_input: { file_path: join(repo, SOURCE), content: "" },
    };
    expect(await decide(JSON.stringify(harmless))).toEqual({ code: 0, output: "" });
  });
});

describe("cli", () => {
  test("runs a script in the current directory and sets the exit code", async () => {
    let seen = "";
    await cli(async (_argv, cwd) => {
      seen = cwd;
      return { code: 3, output: "" };
    });
    expect(process.exitCode).toBe(3);
    expect(seen).toBe(process.cwd());
    process.exitCode = 0;
  });

  test("the guard hook reads its payload from stdin", async () => {
    const payload = JSON.stringify({ tool_name: "Edit", tool_input: {} });
    expect(await guard([], repo, async () => payload)).toEqual({ code: 0, output: "" });
  });
});

describe("test:mutate:changed", () => {
  test("WQ-W5-1: mutates only changed, non-test source files outside the app index", () => {
    expect(
      mutationTargets([SOURCE, TEST, "src/mastra/index.ts", "README.md", "", SOURCE, "src/b.ts"]),
    ).toEqual(["src/b.ts", SOURCE]);
  });

  test("WQ-W5-2: runs Stryker on the changed files and fails when it fails", async () => {
    expect((await mutateChanged(BASE, repo)).output).toContain("no changed source files");
    write(SOURCE, "export const a = 2;\n");
    const commands: string[][] = [];
    class FailingStryker extends Repo {
      override exec(command: string[]): number {
        commands.push(command);
        return 1;
      }
    }
    const result = await mutateChanged(BASE, new FailingStryker(repo));
    expect(commands).toEqual([["bunx", "stryker", "run", "--mutate", SOURCE]]);
    expect(result.code).toBe(1);
    expect(result.output).toContain("surviving mutants above the break threshold");
  });

  test("Repo.exec returns the command's exit code", () => {
    expect(new Repo(repo).exec(["git", "status", "--short"])).toBe(0);
  });
});
