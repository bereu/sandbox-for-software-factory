/// <reference path="../rules.d.ts" />

const INDEX = "src/mastra/index.ts";
const RUNNER = "src/runner.ts";
const PROMPT_MANAGEMENT = /\bwithLangfusePrompt\b|\blangfuse\w*\.prompts?\.get\s*\(/i;

export default {
  rules: {
    "langfuse-exporter-and-filter": {
      description: "src/mastra/index.ts exports to Langfuse and keeps SensitiveDataFilter",
      async check(ctx) {
        const index = await ctx.readFile(INDEX);
        for (const name of ["LangfuseExporter", "SensitiveDataFilter"]) {
          if (!new RegExp(`new\\s+${name}\\s*\\(`).test(index)) {
            ctx.report.violation({
              message: `${INDEX} does not construct ${name}. Deployed traces go to Langfuse, with sensitive data redacted (ADR OBS-001).`,
              file: INDEX,
              fix: `Add new ${name}(...) to the Observability config.`,
            });
          }
        }
      },
    },
    "no-langfuse-prompt-management": {
      description: "Prompts are not fetched from Langfuse at runtime",
      async check(ctx) {
        const matches = await ctx.grepFiles(PROMPT_MANAGEMENT, "src/**/*.ts");
        for (const match of matches) {
          ctx.report.violation({
            message:
              "Prompt fetched from Langfuse prompt management. Prompts stay in git so they are reviewed, tested, and evaluated like code (ADR OBS-001, OVERVIEW D13).",
            file: match.file,
            line: match.line,
            fix: "Keep the prompt as agent instructions in src/mastra/agents/.",
          });
        }
      },
    },
    "runner-flushes-observability": {
      description: "src/runner.ts flushes observability before exit",
      async check(ctx) {
        if ((await ctx.glob(RUNNER)).length === 0) return;
        const runner = await ctx.readFile(RUNNER);
        if (!runner.includes("observability.flush(")) {
          ctx.report.violation({
            message: `${RUNNER} never flushes observability; buffered spans are lost when the Job exits (ADR OBS-001).`,
            file: RUNNER,
            fix: "await mastra.observability.flush() in a finally block before exit.",
          });
        }
      },
    },
  },
} satisfies RuleSet;
