---
name: agent-layer-plan
description: chatAgent coexists with the weather example on purpose; the slice plan and why is docs/exec-plans/active/agent-layer.md
metadata:
  type: project
---

On 2026-12-17, slice A1 of the agent layer added `chatAgent` (`src/mastra/agents/chat-agent.ts`, a `build<Name>Agent(model)` factory plus the production instance, registered in `index.ts`). The weather agent/tool/workflow were deliberately kept, not deleted, even though OVERVIEW.md Phase 1 literally says "replace the weather example with `chatAgent`."

**Why:** the weather files are the worked example that ARCH-001, BE-001, BE-002, and GEN-004 cite by name (hermetic test fixture, boundary schemas, retry classification, L3 pattern). Deleting them before `chatAgent` has an equivalent tool/workflow to point to would break those citations for no gain.

**How to apply:** the full slice plan (A2 Slack channel, A3 platform tools, A4 runner, A5 retire weather + repoint the four ADRs' examples) lives in `docs/exec-plans/active/agent-layer.md`, along with the architecture-check findings (C1–C8) and open questions (model/Q1, A5 timing). Read that file before continuing this work rather than re-deriving the plan; update it in the same PR that advances a slice. See [[overview-is-source-of-truth]].
