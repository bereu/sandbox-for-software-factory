/// <reference path="../rules.d.ts" />

const PLATFORM_SDK_IMPORT = /from\s+["'](?:@linear\/sdk|@slack\/web-api|@octokit\/[\w-]+)["']/;
const WRITE_VERB_ID =
  /\bid:\s*["'][\w-]*\b(?:create|update|delete|close|assign|merge|post|comment|transition)\b[\w-]*["']/;
const APPROVAL = /requireApproval:\s*true/;

export default {
  rules: {
    "platform-sdks-in-lib-only": {
      description: "Platform SDKs are imported only under src/lib/",
      async check(ctx) {
        const matches = await ctx.grepFiles(PLATFORM_SDK_IMPORT, "src/**/*.ts");
        for (const match of matches) {
          if (match.file.startsWith("src/lib/")) continue;
          ctx.report.violation({
            message:
              "A platform SDK is imported outside src/lib/. SDK calls in tools cannot be unit-tested and duplicate error mapping (ADR ARCH-003, ARCH-001).",
            file: match.file,
            line: match.line,
            fix: "Wrap the SDK in src/lib/{linear,slack,github}/ and call that from the tool.",
          });
        }
      },
    },
    "write-tools-require-approval": {
      description: "Tools whose id contains a write verb set requireApproval: true",
      async check(ctx) {
        const files = (await ctx.glob("src/mastra/tools/*.ts")).filter(
          (f) => !f.endsWith(".test.ts"),
        );
        const sources = await Promise.all(files.map(async (f) => ctx.readFile(f)));
        for (const [i, file] of files.entries()) {
          const source = sources[i] ?? "";
          if (WRITE_VERB_ID.test(source) && !APPROVAL.test(source)) {
            ctx.report.violation({
              message: `${file} declares a write tool without requireApproval: true. Writes that affect other people need an approval card (ADR ARCH-003, OVERVIEW §3.1).`,
              file,
              fix: "Add requireApproval: true to the createTool options.",
            });
          }
        }
      },
    },
  },
} satisfies RuleSet;
