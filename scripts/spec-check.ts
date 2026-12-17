/**
 * BDD spec check (ADR GEN-007). Every `specs/**\/*.feature` file:
 * - links its exec plan with a `@plan:<name>` tag (docs/exec-plans/{active,completed}/<name>.md);
 * - states its intent as "In order to … / As a … / I want …" in the Feature description;
 * - gives every Scenario exactly one ID tag (`@WQ-W1-1`), unique across specs, with a When and a Then;
 * - has a proof for every Scenario: a test, oracle, eval, or check under src/, oracles/, evals/,
 *   scripts/, or .archgate/ whose code (not a comment) names the ID. `@manual` scenarios say why
 *   in their description instead.
 *
 * Usage: bun scripts/spec-check.ts
 */
import { AstBuilder, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import { IdGenerator, StepKeywordType, type Scenario, type Tag } from "@cucumber/messages";
import { cli, Repo, type RunResult } from "./repo";

const ID_TAG = /^@([A-Z]{2,4}-[A-Z0-9]+-\d+)$/;
const ID = /\b[A-Z]{2,4}-[A-Z0-9]+-\d+\b/g;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;
const INTENT = [/^In order to \S/, /^As an? \S/, /^I want \S/];
const PROOF_GLOBS = [
  "src/**/*.ts",
  "oracles/**/*.ts",
  "evals/**/*.ts",
  "scripts/**/*.ts",
  ".archgate/**/*.ts",
];

export interface SpecScenario {
  name: string;
  line: number;
  ids: string[];
  manual: boolean;
  reason: string;
  hasWhen: boolean;
  hasThen: boolean;
}

export interface SpecFeature {
  path: string;
  plan: string | undefined;
  intent: string[];
  scenarios: SpecScenario[];
}

function toScenario(scenario: Scenario): SpecScenario {
  const tags = scenario.tags.map((t: Tag) => t.name);
  const types = new Set(scenario.steps.map((s) => s.keywordType));
  return {
    name: scenario.name,
    line: scenario.location.line,
    ids: tags.map((t) => ID_TAG.exec(t)?.[1]).filter((id): id is string => id !== undefined),
    manual: tags.includes("@manual"),
    reason: scenario.description.trim(),
    hasWhen: types.has(StepKeywordType.ACTION),
    hasThen: types.has(StepKeywordType.OUTCOME),
  };
}

/** One .feature file, parsed; throws a Gherkin parse error with its location. */
export function parseFeature(path: string, text: string): SpecFeature {
  const parser = new Parser(
    new AstBuilder(IdGenerator.incrementing()),
    new GherkinClassicTokenMatcher(),
  );
  const feature = parser.parse(text).feature;
  if (feature === undefined) return { path, plan: undefined, intent: [], scenarios: [] };
  const scenarios = feature.children.flatMap((child) => [
    ...(child.scenario ? [child.scenario] : []),
    ...(child.rule?.children ?? []).flatMap((c) => (c.scenario ? [c.scenario] : [])),
  ]);
  return {
    path,
    plan: feature.tags.map((t) => /^@plan:(.+)$/.exec(t.name)?.[1]).find((p) => p !== undefined),
    intent: feature.description
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l !== ""),
    scenarios: scenarios.map(toScenario),
  };
}

function scenarioFindings(path: string, s: SpecScenario): string[] {
  const at = `${path}:${s.line} "${s.name}"`;
  return [
    ...(s.ids.length === 1
      ? []
      : [`${at} needs exactly one ID tag like @XX-S1-1, has ${s.ids.length}`]),
    ...(s.hasWhen ? [] : [`${at} has no When step: name the action whose result it specifies`]),
    ...(s.hasThen ? [] : [`${at} has no Then step: name the observable outcome`]),
    ...(s.manual && s.reason === ""
      ? [`${at} is @manual but its description gives no reason`]
      : []),
  ];
}

/** Plan link, intent, and scenario shape for one feature. */
export function featureFindings(
  feature: SpecFeature,
  planExists: (plan: string) => boolean,
): string[] {
  const { path, plan, intent } = feature;
  const intentOk = INTENT.every((pattern, i) => pattern.test(intent[i] ?? ""));
  return [
    ...(plan === undefined ? [`${path} has no @plan:<exec-plan-name> tag on its Feature`] : []),
    ...(plan !== undefined && !planExists(plan)
      ? [
          `${path} links @plan:${plan}, but docs/exec-plans/{active,completed}/${plan}.md does not exist`,
        ]
      : []),
    ...(intentOk
      ? []
      : [
          `${path} must open its Feature description with "In order to …", "As a …", "I want …" (its intent)`,
        ]),
    ...(feature.scenarios.length === 0 ? [`${path} has no scenarios`] : []),
    ...feature.scenarios.flatMap((s) => scenarioFindings(path, s)),
  ];
}

/** IDs named by code lines (not comments) in proof files. */
export function provenIds(texts: string[]): Set<string> {
  const ids = new Set<string>();
  for (const line of texts.flatMap((t) => t.split("\n")).filter((l) => !COMMENT_LINE.test(l))) {
    for (const [id] of line.matchAll(ID)) ids.add(id);
  }
  return ids;
}

/** Duplicate IDs across features, and non-manual scenarios no proof names. */
export function proofFindings(features: SpecFeature[], proven: Set<string>): string[] {
  const defined = features.flatMap(({ path, scenarios }) =>
    scenarios.flatMap((s) =>
      s.ids.map((id) => ({ id, at: `${path}:${s.line}`, manual: s.manual })),
    ),
  );
  const first = new Map<string, string>();
  const findings: string[] = [];
  for (const { id, at, manual } of defined) {
    const earlier = first.get(id);
    if (earlier === undefined) first.set(id, at);
    else findings.push(`${id} is defined twice: ${earlier} and ${at}`);
    if (!manual && !proven.has(id)) {
      findings.push(
        `${id} (${at}) has no proof: write the test that checks it and name it test("${id}: …")`,
      );
    }
  }
  return findings;
}

const glob = (cwd: string, pattern: string): string[] => [
  ...new Bun.Glob(pattern).scanSync({ cwd, dot: true }),
];

export async function run(_argv: string[], cwd: string): Promise<RunResult> {
  const repo = new Repo(cwd);
  const paths = glob(cwd, "specs/**/*.feature").toSorted();
  const proofPaths = PROOF_GLOBS.flatMap((g) => glob(cwd, g));
  const [texts, proofs] = await Promise.all([
    Promise.all(paths.map(async (p) => repo.read(p))),
    Promise.all(proofPaths.map(async (p) => repo.read(p))),
  ]);
  const plans = new Set(
    glob(cwd, "docs/exec-plans/{active,completed}/*.md").map((p) => p.replace(/^.*\/|\.md$/g, "")),
  );
  const parseErrors: string[] = [];
  const features = paths.flatMap((path, i) => {
    try {
      return [parseFeature(path, texts[i] ?? "")];
    } catch (error) {
      parseErrors.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  });
  const findings = [
    ...parseErrors,
    ...features.flatMap((f) => featureFindings(f, (plan) => plans.has(plan))),
    ...proofFindings(features, provenIds(proofs)),
  ];
  const count = features.reduce((n, f) => n + f.scenarios.length, 0);
  if (findings.length === 0) {
    return {
      code: 0,
      output: `specs ok: ${features.length} features, ${count} scenarios, every one proven\n`,
    };
  }
  return {
    code: 1,
    output: `Spec check failed (ADR GEN-007):\n${findings.map((f) => `  ${f}`).join("\n")}\n`,
  };
}

if (import.meta.main) await cli(run);
