// Archgate oxlint plugin: linter-level enforcement of ADRs in .archgate/adrs/.
// Enable rules in .oxlintrc.json as "archgate/<rule-name>".
//
// context.report() has no separate "fix"/"help" field (verified: oxlint only
// renders `message`), so every message states what's wrong, why it's wrong,
// and the fix, in that order: "<what>. <why>. Fix: <how>."

const DISABLE_DIRECTIVE = /^\s*(?:oxlint|eslint)-disable(-next-line|-line)?\b(.*)$/s;
const MASTRA_FACTORIES = new Set(["createTool", "createStep", "createWorkflow"]);
const REQUIRED_SCHEMAS = ["inputSchema", "outputSchema"];

function explain(what, why, fix) {
  return `${what} ${why} Fix: ${fix}`;
}

/** GEN-003: every disable comment is scoped to a line and carries a reason after `--`. */
const requireDisableReason = {
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const match = DISABLE_DIRECTIVE.exec(comment.value);
          if (!match) continue;
          const [, scope, rest] = match;
          if (!scope) {
            context.report({
              loc: comment.loc,
              message: explain(
                "File-wide lint disable.",
                "It silences every rule for the rest of the file (or the whole file, for a block comment), so a new violation introduced later goes unnoticed (ADR GEN-003).",
                "replace it with a line-scoped `oxlint-disable-next-line <rule> -- <reason>` on the exact line, or fix the code instead.",
              ),
            });
          } else if (!/\s--\s*\S/.test(rest)) {
            context.report({
              loc: comment.loc,
              message: explain(
                "Lint disable without a stated reason.",
                "A reviewer can't tell whether the suppression is still justified, or ever was, and it can't be audited later (ADR GEN-003).",
                "append ` -- <why this is safe>` after the rule name, e.g. `oxlint-disable-next-line typescript/no-explicit-any -- SDK callback is untyped upstream`, or fix the code instead.",
              ),
            });
          }
        }
      },
    };
  },
};

function propertyNames(objectExpression) {
  return new Set(
    objectExpression.properties
      .filter((p) => p.type === "Property" && p.key.type === "Identifier")
      .map((p) => p.key.name),
  );
}

/** BE-001: Mastra tools, steps, and workflows declare Zod input and output schemas. */
const requireIoSchemas = {
  create(context) {
    return {
      CallExpression(node) {
        const { callee } = node;
        if (callee.type !== "Identifier" || !MASTRA_FACTORIES.has(callee.name)) return;
        const [config] = node.arguments;
        if (config?.type !== "ObjectExpression") return;
        const present = propertyNames(config);
        const missing = REQUIRED_SCHEMAS.filter((name) => !present.has(name));
        if (missing.length > 0) {
          const schemas = missing.join(" and ");
          const pronoun = missing.length > 1 ? "them" : "it";
          context.report({
            node,
            message: explain(
              `${callee.name}() is missing ${schemas}.`,
              `Mastra will not validate ${pronoun} at runtime, so a malformed value can reach execute() unchecked and Studio can't show its shape (ADR BE-001).`,
              `declare ${schemas} as Zod schema(s), e.g. z.object({ ... }).`,
            ),
          });
        }
      },
    };
  },
};

export default {
  meta: { name: "archgate" },
  rules: {
    "require-disable-reason": requireDisableReason,
    "require-io-schemas": requireIoSchemas,
  },
};
