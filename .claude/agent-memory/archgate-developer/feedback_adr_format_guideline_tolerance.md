---
name: adr-format-guideline-tolerance
description: User accepts cosmetic adr-author guideline deviations (do/don't counts, one rule name) without requiring a fix
metadata:
  type: feedback
---

When an ADR audit (2026-12-17) found pre-existing, non-blocking deviations from the `archgate:adr-author` skill's quality guidelines — ARCH-001 and BE-001 with 4 positive consequences instead of 5–10, BE-001/GEN-003 with 4 Don'ts instead of 5–8, GEN-004 with 9 Don'ts, and INFRA-001's one rule named `cloud_run_image_has_ignore_changes` instead of hyphen-case — and these were offered as optional fixes, the user replied "It is OK" and moved on without asking for them.

**Why:** these are the skill's authoring-quality guidelines (item-count ranges, naming style), not Archgate's enforced rules (frontmatter shape, required sections, Do/DON'T prefixes, Risk-needs-Mitigation, `rules.ts` shape) — `archgate check` and `archgate doctor` both pass regardless. The user treats the enforced rules as the bar, not the guidelines.

**How to apply:** keep checking and fixing genuine structural/rule violations (missing sections, broken cross-references, undocumented rules, wrong frontmatter order). Don't re-propose fixing pure item-count or naming-style gaps in already-reviewed ADRs unless the user asks, and don't block new ADRs on hitting the guideline ranges exactly — a tight, accurate 4-item list beats a padded 5-item one. See [[overview-is-source-of-truth]].
