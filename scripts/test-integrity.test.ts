import { describe, expect, test } from "bun:test";
import {
  deletedTests,
  fewerExpects,
  loweredCoverage,
  loweredMutationBreak,
  weakenedLint,
} from "./test-integrity";
import { weakening, type HookInput } from "./guard-test-edits";

const TEST_PATH = "src/lib/a.test.ts";
const ASSERT_A = "expect(a).toBe(1);";
const onlyASource = (p: string): boolean => p === "src/lib/a.ts";
const edit = (old_string: string, new_string: string, file_path = TEST_PATH): HookInput => ({
  tool_name: "Edit",
  tool_input: { file_path, old_string, new_string },
});

describe("test integrity (CI and validate)", () => {
  test("WQ-W4-1: deleting a test whose source still exists fails", () => {
    expect(deletedTests([TEST_PATH, "src/lib/gone.test.ts", "src/lib/b.ts"], onlyASource)).toEqual([
      `${TEST_PATH} was deleted but src/lib/a.ts still exists`,
    ]);
  });

  test("WQ-W4-2: a test that loses expect( calls is reported", () => {
    const before = `${ASSERT_A}\nexpect(b).toBe(2);\n`;
    expect(fewerExpects(TEST_PATH, before, `${ASSERT_A}\n`)).toBe(
      `${TEST_PATH} lost 1 expect( call(s)`,
    );
    expect(fewerExpects(TEST_PATH, before, `${before}expect(c).toBe(3);\n`)).toBeUndefined();
  });

  test("WQ-W4-3: lowering a coverage, mutation, or lint threshold fails", () => {
    expect(
      loweredCoverage(
        "coverageThreshold = { lines = 0.9, functions = 0.9 }",
        "coverageThreshold = { lines = 0.8, functions = 0.9 }",
      ),
    ).toEqual(["bunfig.toml coverageThreshold.lines fell from 0.9 to 0.8"]);
    expect(
      loweredMutationBreak('{"thresholds":{"break":70}}', '{"thresholds":{"break":60}}'),
    ).toEqual(["stryker.config.json thresholds.break fell from 70 to 60"]);
    expect(loweredMutationBreak("", '{"thresholds":{"break":60}}')).toEqual([]);
    expect(
      weakenedLint(
        '"eslint/no-empty": "error",\n"eslint/complexity": ["error", { "max": 10 }]',
        '"eslint/no-empty": "off",\n"eslint/complexity": ["error", { "max": 12 }]',
      ),
    ).toEqual(['.oxlintrc.json no longer sets eslint/no-empty to "error"']);
  });
});

describe("edit-time guard (Claude Code PreToolUse)", () => {
  test("WQ-W4-4: an agent edit that removes an assertion or skips a test is blocked", () => {
    expect(weakening(edit(ASSERT_A, ""), "")).toBe("removes 1 expect( call(s)");
    expect(weakening(edit('test("a", f)', 'test.skip("a", f)'), "")).toBe(
      "adds .skip/.only/.todo/.fails",
    );
    const write: HookInput = {
      tool_name: "Write",
      tool_input: { file_path: "oracles/x.oracle.ts", content: "" },
    };
    expect(weakening(write, "expect(x)")).toBe("removes 1 expect( call(s)");
  });

  test("WQ-W4-5: adding assertions, and edits outside test files, pass", () => {
    expect(weakening(edit("", ASSERT_A), "")).toBeUndefined();
    expect(weakening(edit("expect(a)", "", "src/lib/a.ts"), "")).toBeUndefined();
    const multi: HookInput = {
      tool_name: "MultiEdit",
      tool_input: {
        file_path: TEST_PATH,
        edits: [{ old_string: "expect(a).toBe(1)", new_string: "expect(a).toBe(2)" }],
      },
    };
    expect(weakening(multi, "")).toBeUndefined();
  });
});
