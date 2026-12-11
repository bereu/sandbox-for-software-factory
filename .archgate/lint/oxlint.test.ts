import { describe, expect, test } from "bun:test";
import { z } from "zod";

const reportSchema = z.object({
  diagnostics: z.array(z.object({ code: z.string(), filename: z.string() })),
});

function lintFixture(file: string): string[] {
  const result = Bun.spawnSync([
    "bunx",
    "oxlint",
    "-c",
    ".archgate/lint/fixtures/oxlint.fixture.json",
    "--format",
    "json",
    `.archgate/lint/fixtures/${file}`,
  ]);
  const { diagnostics } = reportSchema.parse(JSON.parse(result.stdout.toString()));
  return diagnostics.map((d) => d.code).toSorted();
}

describe("archgate oxlint plugin", () => {
  test("reports every violation in the violations fixture", () => {
    expect(lintFixture("violations.ts")).toEqual([
      "archgate(require-disable-reason)",
      "archgate(require-disable-reason)",
      "archgate(require-io-schemas)",
      "archgate(require-io-schemas)",
    ]);
  });

  test("reports nothing in the valid fixture", () => {
    expect(lintFixture("valid.ts")).toEqual([]);
  });
});
