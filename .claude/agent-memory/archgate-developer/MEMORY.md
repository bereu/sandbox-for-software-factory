# Memory Index

- [Context7 CLI, not MCP](reference_context7_cli.md) — the MCP tool's API key is invalid here; use `npx ctx7@latest` instead.
- [Concurrent sessions on this repo](project_concurrent_sessions.md) — multiple Claude Code sessions run here at once; coordinate via SendMessage, don't reflexively revert peer edits.
- [Archgate rule authoring pitfalls](project_archgate_rule_authoring.md) — override shadowing, self-matching tokens; always probe a rules.ts check with a violating mutation.
- [OVERVIEW.md is source of truth](project_overview_is_source_of_truth.md) — fix ADRs to match OVERVIEW, not vice versa; lists OVERVIEW decisions still lacking ADRs.
- [ADR format guideline tolerance](feedback_adr_format_guideline_tolerance.md) — don't re-propose fixing cosmetic adr-author item-count/naming gaps the user already waved off.
- [Agent layer plan](project_agent_layer_plan.md) — chatAgent added alongside (not replacing) the weather example; full slice plan in docs/exec-plans/active/agent-layer.md.
- [TypeScript code harness](project_typescript_code_harness.md) — why Oxc/Bun over ESLint/Vitest, why errors-only, why the Stop-hook loop guard, the `exactOptionalPropertyTypes` sharp edge.
