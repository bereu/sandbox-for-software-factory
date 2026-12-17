/// <reference path="../rules.d.ts" />

const CONFIG = ".oxlintrc.json";

const REQUIRED_RULES = [
  "eslint/no-new-func",
  "sonarjs/no-hardcoded-passwords",
  "sonarjs/no-hardcoded-ip",
  "sonarjs/os-command",
  "security/detect-unsafe-regex",
  "security/detect-child-process",
  "security/detect-non-literal-regexp",
  "regexp/no-super-linear-backtracking",
  "no-secrets/no-secrets",
  "sonarjs/no-identical-functions",
  "sonarjs/no-duplicate-string",
  "eslint/no-duplicate-imports",
  "eslint/no-param-reassign",
  "eslint/no-empty",
  "typescript/only-throw-error",
  "eslint/prefer-promise-reject-errors",
  "ai-guard/no-catch-without-use",
  "typescript/return-await",
  "eslint/eqeqeq",
  "typescript/strict-boolean-expressions",
  "typescript/no-unnecessary-condition",
  "typescript/explicit-module-boundary-types",
  "eslint/no-empty-function",
  "eslint/no-warning-comments",
  "ai-guard/no-assertionless-test",
  "ai-guard/no-tautological-assertion",
  "sonarjs/cognitive-complexity",
  "node/no-process-env",
];

const APPROVED_PLUGINS = [
  "eslint-plugin-sonarjs",
  "eslint-plugin-security",
  "eslint-plugin-regexp",
  "eslint-plugin-no-secrets",
  "eslint-plugin-ai-guard",
  "@tanstack/eslint-plugin-oracles",
];

const EXACT_VERSION = /^\d+\.\d+\.\d+$/;

// Scoped overrides this ADR approves: rule -> the only `files` globs it may be turned off for.
const APPROVED_OVERRIDES: Readonly<Record<string, readonly string[]>> = {
  "node/no-process-env": ["src/mastra/index.ts", "src/lib/config/**"],
  "security/detect-non-literal-regexp": [".archgate/adrs/*.rules.ts"],
  "sonarjs/no-duplicate-string": ["oracles/**/*.oracle.ts"],
};

interface Override {
  files: string[];
  rules: Record<string, unknown>;
}

function isEnabledAsError(config: string, rule: string): boolean {
  return config.includes(`"${rule}": "error"`) || config.includes(`"${rule}": ["error"`);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function isOverride(value: unknown): value is Override {
  return (
    typeof value === "object" &&
    value !== null &&
    "files" in value &&
    isStringArray(value.files) &&
    "rules" in value &&
    typeof value.rules === "object" &&
    value.rules !== null
  );
}

/** .oxlintrc.json is JSONC; all its comments are full-line `//` comments. */
function parseOverrides(text: string): Override[] {
  const parsed: unknown = JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));
  if (typeof parsed !== "object" || parsed === null || !("overrides" in parsed)) return [];
  const list: unknown = parsed.overrides;
  return Array.isArray(list) ? list.filter(isOverride) : [];
}

export default {
  rules: {
    "required-rules-enabled": {
      description: "Every GEN-005 rule is enabled as an error in .oxlintrc.json",
      async check(ctx) {
        const config = await ctx.readFile(CONFIG);
        for (const rule of REQUIRED_RULES.filter((r) => !isEnabledAsError(config, r))) {
          ctx.report.violation({
            message: `${rule} is not enabled as "error" in ${CONFIG}. It guards a documented vibe-coding failure mode, so turning it off or down lets that class of bug ship unchecked (ADR GEN-005).`,
            file: CONFIG,
            fix: `Set "${rule}": "error" in ${CONFIG} and fix the code it reports. For a recurring false positive, configure the rule or add a commented override (ADR GEN-003).`,
          });
        }
      },
    },
    "overrides-within-approved-scope": {
      description: "Overrides turn GEN-005 rules off only for the scopes this ADR approves",
      async check(ctx) {
        const overrides = parseOverrides(await ctx.readFile(CONFIG));
        for (const { files, rules } of overrides) {
          for (const rule of REQUIRED_RULES.filter((r) => rules[r] === "off")) {
            const allowed = APPROVED_OVERRIDES[rule] ?? [];
            const unapproved = files.filter((f) => !allowed.includes(f));
            if (unapproved.length > 0) {
              ctx.report.violation({
                message: `An override in ${CONFIG} turns ${rule} off for ${unapproved.join(", ")}. A top-level "error" is meaningless if an override silently removes the rule from those files, so that failure mode goes unchecked there (ADR GEN-005).`,
                file: CONFIG,
                fix: `Fix the code instead, or narrow the override to an approved scope. To approve a new scope, amend ADR GEN-005 (APPROVED_OVERRIDES) with the reason, and comment the override (ADR GEN-003).`,
              });
            }
          }
        }
      },
    },
    "plugins-registered-and-pinned": {
      description: "Approved ESLint plugins are in jsPlugins and pinned to exact versions",
      async check(ctx) {
        const [config, pkg] = await Promise.all([
          ctx.readFile(CONFIG),
          ctx.readJSON("package.json"),
        ]);
        for (const plugin of APPROVED_PLUGINS) {
          if (!config.includes(`"${plugin}"`)) {
            ctx.report.violation({
              message: `${plugin} is not listed in ${CONFIG} jsPlugins, so none of its GEN-005 rules run (ADR GEN-005).`,
              file: CONFIG,
              fix: `Add "${plugin}" to the jsPlugins array in ${CONFIG}.`,
            });
          }
          const version = pkg.devDependencies?.[plugin];
          if (version === undefined || !EXACT_VERSION.test(version)) {
            ctx.report.violation({
              message: `${plugin} is ${version === undefined ? "missing from devDependencies" : `pinned with a range (${version})`}. oxlint jsPlugins is alpha, so an unreviewed plugin upgrade can silently stop rules from firing (ADR GEN-005).`,
              file: "package.json",
              fix: `Run \`bun add -d --exact ${plugin}@<version>\` and re-run the deliberate-violation probe in the upgrade PR.`,
            });
          }
        }
      },
    },
  },
} satisfies RuleSet;
