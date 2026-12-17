---
name: overview-is-source-of-truth
description: When OVERVIEW.md and an ADR disagree, the user treats OVERVIEW.md as correct and wants the ADR fixed
metadata:
  type: project
---

On 2026-12-17 the user said "The Overview is correct. But ADR may be missing or conflict" and asked to align the ADRs with it. ARCH-002, ARCH-003, SEC-001, and OBS-001 were authored from OVERVIEW.md §3/§6 that day.

**Why:** OVERVIEW.md is the reviewed design. ADRs are what turns its decisions into enforced rules.

**How to apply:** when an ADR contradicts OVERVIEW.md, fix the ADR, not OVERVIEW. If OVERVIEW itself looks wrong, flag it to the user instead of editing it. As of 2026-12-17, these OVERVIEW decisions still have no ADR because no code exists for them yet: D10 (Vertex AI; the code still uses OPENAI_API_KEY), §5.4 Zod config, SQL migrations, and the §5.3 deploy workflow. See [[archgate-rule-authoring]].
