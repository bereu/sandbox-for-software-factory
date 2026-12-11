/// <reference path="../rules.d.ts" />

const CONFIG = ".oxlintrc.json";

export default {
  rules: {
    "io-schema-lint-enabled": {
      description: "archgate/require-io-schemas stays enabled as an error",
      async check(ctx) {
        const config = await ctx.readFile(CONFIG);
        if (!/"archgate\/require-io-schemas"\s*:\s*"error"/.test(config)) {
          ctx.report.violation({
            message:
              ".oxlintrc.json no longer enables archgate/require-io-schemas as an error. Without it, a new Mastra tool, step, or workflow can ship with no input or output validation and nothing catches it (ADR BE-001).",
            file: CONFIG,
            fix: 'Set "archgate/require-io-schemas": "error" back in .oxlintrc.json.',
          });
        } else if (config.includes('"archgate/require-io-schemas": "off"')) {
          ctx.report.violation({
            message:
              'An override in .oxlintrc.json turns archgate/require-io-schemas off. The top-level "error" no longer protects the files that override matches, so Mastra primitives there can ship without input or output validation (ADR BE-001).',
            file: CONFIG,
            fix: 'Remove "archgate/require-io-schemas": "off" from the override; this rule has no approved exceptions.',
          });
        }
      },
    },
    "no-json-cast": {
      description: "External JSON is parsed with Zod, never cast",
      async check(ctx) {
        const matches = await ctx.grepFiles(/\.json\(\)\)*\s+as\s/, "src/**/*.ts");
        for (const match of matches) {
          ctx.report.violation({
            message:
              "External JSON is cast with `as` instead of validated. A cast is only a compile-time assertion — if the API's real response ever differs from the asserted shape, the mismatch surfaces later as a confusing runtime error instead of failing right at the parse site (ADR BE-001).",
            file: match.file,
            line: match.line,
            fix: "Define a Zod schema for the response and use `schema.parse(await response.json())` instead of the cast.",
          });
        }
      },
    },
  },
} satisfies RuleSet;
