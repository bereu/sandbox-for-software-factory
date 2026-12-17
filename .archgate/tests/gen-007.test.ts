import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";

// Runs the real GEN-007 rules through the archgate CLI against a throwaway project.
const ROOT = join(import.meta.dir, "..", "..");
const ARCHGATE = join(ROOT, "node_modules", ".bin", "archgate");
const RULES = "GEN-007-spec-and-acceptance-criteria-traceability";
const WIRED = JSON.stringify({
  scripts: { validate: "bun run test:specs", "test:specs": "bun scripts/spec-check.ts" },
});
const reportSchema = z.object({
  results: z.array(z.object({ ruleId: z.string(), totalViolations: z.number() })),
});

let project = "";

function write(path: string, text: string): void {
  const full = join(project, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

function setUp(): void {
  project = mkdtempSync(join(tmpdir(), "gen-007-"));
  for (const ext of [".md", ".rules.ts"]) {
    cpSync(join(ROOT, ".archgate/adrs", RULES + ext), join(project, ".archgate/adrs", RULES + ext));
  }
  cpSync(join(ROOT, ".archgate/config.json"), join(project, ".archgate/config.json"));
  write("package.json", WIRED);
  Bun.spawnSync(["git", "init", "-q"], { cwd: project });
}

/** Rule ID → violation count from `archgate check`. */
function check(): Record<string, number> {
  const { stdout } = Bun.spawnSync([ARCHGATE, "check", "--output", "json", "--verbose"], {
    cwd: project,
  });
  const counts: Record<string, number> = {};
  for (const r of reportSchema.parse(JSON.parse(stdout.toString())).results) {
    counts[r.ruleId] = r.totalViolations;
  }
  return counts;
}

afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("GEN-007 spec governance", () => {
  test("WQ-W6-2: removing the spec check, misplacing a spec, or listing criteria in a plan fails", () => {
    setUp();
    expect(check()).toMatchObject({
      "spec-check-wired": 0,
      "features-in-specs-dir": 0,
      "no-criteria-in-plans": 0,
    });
    write("package.json", JSON.stringify({ scripts: { validate: "bun test" } }));
    write("docs/x.feature", "Feature: misplaced\n");
    write("docs/exec-plans/active/p.md", "- **ZZ-S1-1** WHEN x, the system SHALL y.\n");
    expect(check()).toMatchObject({
      "spec-check-wired": 2,
      "features-in-specs-dir": 1,
      "no-criteria-in-plans": 1,
    });
  }, 30_000);

  test("a plan that references a scenario ID in prose is not a criterion list", () => {
    setUp();
    write("docs/exec-plans/active/p.md", "Slice W1 is proven by `@ZZ-S1-1` in specs/x.feature.\n");
    expect(check()["no-criteria-in-plans"]).toBe(0);
    write("specs/area/x.feature", "Feature: placed\n");
    expect(check()["features-in-specs-dir"]).toBe(0);
  }, 30_000);
});
