import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { featureFindings, parseFeature, proofFindings, provenIds, run } from "./spec-check";

const PATH = "specs/x.feature";
const INTENT = "  In order to ship safely\n  As a maintainer\n  I want proof";
const SCENARIO =
  "  @ZZ-S1-1\n  Scenario: works\n    Given a thing\n    When it runs\n    Then it works\n";
const feature = (head: string, body = SCENARIO): string =>
  `${head}\nFeature: X\n${INTENT}\n\n${body}`;
const PLAN_TAG = "@plan:p";
const always = (): boolean => true;

describe("spec check: feature shape", () => {
  test("WQ-W1-4: a feature needs its intent and a plan link that exists", () => {
    expect(featureFindings(parseFeature(PATH, feature(PLAN_TAG)), always)).toEqual([]);
    const noPlan = featureFindings(parseFeature(PATH, feature("")), always);
    expect(noPlan).toEqual([`${PATH} has no @plan:<exec-plan-name> tag on its Feature`]);
    const missingPlan = featureFindings(parseFeature(PATH, feature(PLAN_TAG)), () => false);
    expect(missingPlan[0]).toContain("docs/exec-plans/{active,completed}/p.md does not exist");
    const noIntent = parseFeature(PATH, `${PLAN_TAG}\nFeature: X\n  Some text\n\n${SCENARIO}`);
    expect(featureFindings(noIntent, always)).toEqual([
      `${PATH} must open its Feature description with "In order to …", "As a …", "I want …" (its intent)`,
    ]);
  });

  test("WQ-W1-5: a scenario needs one ID, a When, a Then, and a reason when manual", () => {
    const body =
      "  Rule: r\n    @manual\n    Scenario: bad\n      Given only context\n\n    @ZZ-S1-2\n    Scenario: ok\n      When it runs\n      Then it works\n";
    const at = `${PATH}:9 "bad"`;
    expect(featureFindings(parseFeature(PATH, feature(PLAN_TAG, body)), always)).toEqual([
      `${at} needs exactly one ID tag like @XX-S1-1, has 0`,
      `${at} has no When step: name the action whose result it specifies`,
      `${at} has no Then step: name the observable outcome`,
      `${at} is @manual but its description gives no reason`,
    ]);
  });

  test("an empty feature file and a feature without scenarios are reported", () => {
    expect(parseFeature(PATH, "")).toEqual({
      path: PATH,
      plan: undefined,
      intent: [],
      scenarios: [],
    });
    const empty = featureFindings(parseFeature(PATH, feature(PLAN_TAG, "")), always);
    expect(empty).toEqual([`${PATH} has no scenarios`]);
  });
});

describe("spec check: proof", () => {
  test("WQ-W1-1: an unproven scenario fails until a test carries its ID", () => {
    const parsed = [parseFeature(PATH, feature(PLAN_TAG))];
    expect(proofFindings(parsed, new Set())).toEqual([
      `ZZ-S1-1 (${PATH}:8) has no proof: write the test that checks it and name it test("ZZ-S1-1: …")`,
    ]);
    expect(proofFindings(parsed, provenIds(['test("ZZ-S1-1: works", f);']))).toEqual([]);
  });

  test("WQ-W1-2: an ID in a comment is not proof; a manual scenario needs none", () => {
    expect(provenIds(["// ZZ-S1-1", " * ZZ-S1-2", "/* ZZ-S1-3 */", "x('ZZ-S1-4')"])).toEqual(
      new Set(["ZZ-S1-4"]),
    );
    const manual = "  @ZZ-S1-1 @manual\n  Scenario: m\n    Human review.\n    When x\n    Then y\n";
    expect(proofFindings([parseFeature(PATH, feature(PLAN_TAG, manual))], new Set())).toEqual([]);
    const noReason = manual.replace("    Human review.\n", "");
    expect(featureFindings(parseFeature(PATH, feature(PLAN_TAG, noReason)), always)).toEqual([
      `${PATH}:8 "m" is @manual but its description gives no reason`,
    ]);
  });

  test("WQ-W1-3: an ID defined twice fails", () => {
    const twice = [
      parseFeature(PATH, feature(PLAN_TAG)),
      parseFeature("specs/y.feature", feature(PLAN_TAG)),
    ];
    expect(proofFindings(twice, new Set(["ZZ-S1-1"]))).toEqual([
      `ZZ-S1-1 is defined twice: ${PATH}:8 and specs/y.feature:8`,
    ]);
  });
});

describe("spec check: run", () => {
  let dir = "";
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "spec-check-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("passes a proven spec and reports parse errors and missing proof", async () => {
    write("docs/exec-plans/active/p.md", "# plan\n");
    write(PATH, feature(PLAN_TAG));
    write("src/a.test.ts", 'test("ZZ-S1-1: works", f);\n');
    expect(await run([], dir)).toEqual({
      code: 0,
      output: "specs ok: 1 features, 1 scenarios, every one proven\n",
    });
    write("src/a.test.ts", "// ZZ-S1-1\n");
    write("specs/broken.feature", "Feature: X\n  Scenario: a\n    Given x\n  Feature: again\n");
    const failed = await run([], dir);
    expect(failed.code).toBe(1);
    expect(failed.output).toContain("specs/broken.feature: Parser errors:\n(4:3): expected:");
    expect(failed.output).toContain("ZZ-S1-1 (specs/x.feature:8) has no proof");
  });
});
