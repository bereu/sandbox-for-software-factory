import { describe, expect, test } from "bun:test";
import { evaluate, parseDiff, parseLcov } from "./diff-coverage";

const INDEX = "src/mastra/index.ts";
const LCOV = ["SF:src/lib/a.ts", "DA:1,1", "DA:2,0", "DA:3,4", "end_of_record", ""].join("\n");

const DIFF = [
  "diff --git a/src/lib/a.ts b/src/lib/a.ts",
  "--- a/src/lib/a.ts",
  "+++ b/src/lib/a.ts",
  "@@ -0,0 +1,3 @@",
  "+++ b/src/lib/a.test.ts",
  "@@ -0,0 +1,9 @@",
  `+++ b/${INDEX}`,
  "@@ -4 +4 @@",
  "+++ /dev/null",
  "",
].join("\n");

describe("diff coverage", () => {
  test("WQ-W3-1: a changed line that no test ran fails the minimum and is named", () => {
    const result = evaluate(parseDiff(DIFF), parseLcov(LCOV));
    expect(result).toEqual({
      executable: 3,
      covered: 2,
      percent: (2 / 3) * 100,
      uncovered: ["src/lib/a.ts:2"],
      unloaded: [INDEX],
    });
  });

  test("WQ-W3-2: test files, deletions, and non-executable lines are not counted", () => {
    const changed = parseDiff(DIFF);
    expect([...changed.keys()]).toEqual(["src/lib/a.ts", INDEX]);
    expect([...(changed.get(INDEX) ?? [])]).toEqual([4]);
    const onlyBlank = evaluate(new Map([["src/lib/a.ts", new Set([9])]]), parseLcov(LCOV));
    expect(onlyBlank.percent).toBe(100);
    expect(onlyBlank.executable).toBe(0);
  });

  test("a hunk header without a count is one line", () => {
    const changed = parseDiff("+++ b/src/x.ts\n@@ -3,2 +7 @@\n@@ -9 +12,2 @@\n");
    expect([...(changed.get("src/x.ts") ?? [])]).toEqual([7, 12, 13]);
  });
});
