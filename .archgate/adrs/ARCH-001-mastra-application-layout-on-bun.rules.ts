/// <reference path="../rules.d.ts" />

const INDEX = "src/mastra/index.ts";
const REGISTERED_DIRS = ["agents", "workflows"];
const FOREIGN_LOCKFILES = ["package-lock.json", "yarn.lock", "pnpm-lock.yaml"];

function moduleName(file: string): string {
  return file.replace(/^.*\//, "").replace(/\.ts$/, "");
}

export default {
  rules: {
    "primitives-registered": {
      description: "Every agent and workflow file is imported by src/mastra/index.ts",
      async check(ctx) {
        const index = await ctx.readFile(INDEX);
        const globs = await Promise.all(
          REGISTERED_DIRS.map(async (dir) => ({
            dir,
            files: await ctx.glob(`src/mastra/${dir}/*.ts`),
          })),
        );
        for (const { dir, files } of globs) {
          for (const file of files.filter((f) => !f.endsWith(".test.ts"))) {
            const importPath = `./${dir}/${moduleName(file)}`;
            if (!index.includes(`"${importPath}"`) && !index.includes(`'${importPath}'`)) {
              ctx.report.violation({
                message: `${file} is not registered on the Mastra instance. An unregistered agent or workflow is invisible in Studio and the REST API — Mastra never sees it (ADR ARCH-001).`,
                file,
                fix: `Import it in ${INDEX} and add it to the \`${dir}\` map.`,
              });
            }
          }
        }
      },
    },
    "lib-framework-agnostic": {
      description: "src/lib must not import @mastra/* packages",
      async check(ctx) {
        const matches = await ctx.grepFiles(/from\s+["']@mastra\//, "src/lib/**/*.ts");
        for (const match of matches) {
          ctx.report.violation({
            message:
              "src/lib imports @mastra/*, but it must stay framework-agnostic. Once it depends on Mastra it can no longer be unit-tested without a Mastra runtime, and the duplication this ADR exists to prevent creeps back in (ADR ARCH-001).",
            file: match.file,
            line: match.line,
            fix: "Move Mastra wiring into src/mastra/ and keep only plain logic in src/lib/.",
          });
        }
      },
    },
    "bun-lockfile-only": {
      description: "Only bun.lock is allowed as a lockfile",
      async check(ctx) {
        const found = await Promise.all(FOREIGN_LOCKFILES.map(async (f) => ctx.glob(f)));
        for (const file of found.flat()) {
          ctx.report.violation({
            message: `${file} found; this project uses Bun only. A second lockfile can drift from bun.lock and resolve different dependency versions locally than CI installs (ADR ARCH-001).`,
            file,
            fix: `Delete ${file} and install with \`bun install\`.`,
          });
        }
      },
    },
    "single-mastra-instance": {
      description: "Only src/mastra/index.ts (and test fixtures) construct a Mastra instance",
      async check(ctx) {
        const matches = await ctx.grepFiles(/\bnew\s+Mastra\s*\(/, "src/**/*.ts");
        for (const match of matches) {
          if (match.file === INDEX || match.file.endsWith(".test.ts")) continue;
          ctx.report.violation({
            message: `${match.file} constructs a second Mastra instance. The server and src/runner.ts share the one in ${INDEX}, so primitives cannot drift between entrypoints (ADR ARCH-001).`,
            file: match.file,
            line: match.line,
            fix: `Import { mastra } from ${INDEX} and resolve primitives by registry key.`,
          });
        }
      },
    },
    "src-does-not-import-evals": {
      description: "src/ never imports from evals/",
      async check(ctx) {
        const matches = await ctx.grepFiles(/from\s+["'][./]*evals\//, "src/**/*.ts");
        for (const match of matches) {
          ctx.report.violation({
            message:
              "src/ imports from evals/. Eval code calls real models and must never ship in the image (ADR ARCH-001).",
            file: match.file,
            line: match.line,
            fix: "Move the shared code into src/lib/ and import it from evals/ instead.",
          });
        }
      },
    },
  },
} satisfies RuleSet;
