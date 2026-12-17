import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

// Proofs for docs/exec-plans/active/dev-workflow-and-quality.md that live in configuration.
const ROOT = join(import.meta.dir, "..", "..");
const reportSchema = z.object({
  results: z.array(z.object({ ruleId: z.string(), status: z.string() })),
});
const read = async (path: string): Promise<string> => Bun.file(join(ROOT, path)).text();

describe("development workflow configuration", () => {
  test("WQ-W0-1: tests run in random order on the Bun version CI pins", async () => {
    const [pkg, ci] = await Promise.all([read("package.json"), read(".github/workflows/ci.yml")]);
    expect(pkg).toContain('"test": "bun test --randomize');
    expect(ci).toContain(`bun-version: ${Bun.version}`);
  });

  test("WQ-W2-1: the verifier subagent cannot edit files", async () => {
    const agent = await read(".claude/agents/verifier.md");
    const tools = /^tools:(.*)$/m.exec(agent)?.[1] ?? "";
    expect(tools.split(",").map((t) => t.trim())).toEqual(["Read", "Grep", "Glob", "Bash"]);
    expect(agent).toMatch(/^disallowedTools: Write, Edit, NotebookEdit$/m);
  });

  test("WQ-W4-6: a human owns every file that sets a quality threshold or gate", async () => {
    const owners = await read(".github/CODEOWNERS");
    for (const path of [
      "/bunfig.toml",
      "/stryker.config.json",
      "/.oxlintrc.json",
      "/.archgate/",
      "/scripts/",
      "/.claude/settings.json",
      "/.github/",
    ]) {
      const line = owners.split("\n").find((l) => l.startsWith(`${path} `)) ?? "";
      expect(line.split(/\s+/)).toEqual([path, "@bereu"]);
    }
  });

  test("WQ-W6-1: archgate check fails when the mutation break threshold is lowered", () => {
    const project = mkdtempSync(join(tmpdir(), "gen-004-"));
    try {
      const adr = "GEN-004-test-strategy-for-agent-driven-development";
      for (const ext of [".md", ".rules.ts"]) {
        cpSync(join(ROOT, ".archgate/adrs", adr + ext), join(project, ".archgate/adrs", adr + ext));
      }
      cpSync(join(ROOT, ".archgate/config.json"), join(project, ".archgate/config.json"));
      writeFileSync(join(project, "stryker.config.json"), '{ "thresholds": { "break": 50 } }');
      Bun.spawnSync(["git", "init", "-q"], { cwd: project });
      const { stdout } = Bun.spawnSync(
        [join(ROOT, "node_modules/.bin/archgate"), "check", "--output", "json", "--verbose"],
        {
          cwd: project,
        },
      );
      const { results } = reportSchema.parse(JSON.parse(stdout.toString()));
      expect(results.find((r) => r.ruleId === "mutation-break-floor")?.status).toBe("fail");
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  }, 30_000);
});
