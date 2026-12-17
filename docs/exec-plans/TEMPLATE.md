# PLAN: <Title>

Status: proposed | in progress | done (YYYY-MM-DD). Code: `<XX>` (2–4 capital letters, unique across plans; prefixes every scenario ID). Spec: `specs/<area>/<plan-file-name>.feature`. Design source: <OVERVIEW.md section or issue>. Binding rules: <ADR IDs>.

## 1. Context

Why this work exists, in a few sentences. Link the issue, the OVERVIEW.md section, or the probe output that shows the problem.

## 2. Slices

Each slice is one reviewable PR that ends green on `bun run validate`.

| #   | Slice | Files | Status |
| --- | ----- | ----- | ------ |
| S1  |       |       | ⏳     |

## 3. Behavior

Behavior lives in the plan's Gherkin feature, not here (ADR GEN-007): `specs/<area>/<plan-file-name>.feature`. `bun run test:specs` fails until every scenario's ID is named by its proof: a `bun test` name (`test("XX-S1-1: …")`), an oracle `law.statement`, an eval case id, or a check script message. Write the proof first, red.

Start the feature from this skeleton:

```gherkin
@plan:<plan-file-name>
Feature: <the capability, in the user's words>
  In order to <the value it delivers>
  As a <the role that needs it>
  I want <the capability>

  <Context: why now, what is out of scope.>

  Rule: S1 - <the slice's promise>

    @XX-S1-1
    Scenario: <one behavior, stated as a result>
      Given <the state that matters>
      When <the action>
      Then <the observable outcome>

    @XX-S1-2 @manual
    Scenario: <behavior no machine check can prove>
      <Why it is manual, and who checks it.>
      Given <state>
      When <action>
      Then <outcome>
```

Write scenarios declaratively: what a user or caller does and sees, not function names, file paths, or internal steps.

## 4. Open questions

1. <question> — owner, needed by <slice>.

## 5. Decision log

- YYYY-MM-DD, <who>: <decision>. Reason: <why>.
