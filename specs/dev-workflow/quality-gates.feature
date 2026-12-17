@plan:dev-workflow-and-quality
Feature: Machine-checked quality gates for agent-written code
  In order to merge agent-written changes without reading every line
  As a maintainer of the software factory
  I want every change checked for tested lines, real assertions, and specs with proof

  Agents write most of this code and open more PRs than a human can review. The tests,
  not the reviewer, carry quality, so the gates must also stop an agent from weakening them.

  Rule: W0 - tests run in an order nothing depends on

    @WQ-W0-1
    Scenario: The suite runs in random order on the pinned Bun version
      Given the Bun version CI pins
      When the test suite runs
      Then the tests run in random order

  Rule: W1 - every scenario has a proof

    @WQ-W1-1
    Scenario: A scenario that no check names fails the gate
      Given a spec with a scenario that no test names
      When the gate runs
      Then it fails and names the scenario
      And it passes once a test carries the scenario's ID

    @WQ-W1-2
    Scenario: An ID in a comment is not proof, and a manual scenario needs a reason
      Given a scenario whose ID appears only in a code comment
      When the gate runs
      Then the scenario still counts as unproven
      And a manual scenario without a stated reason fails

    @WQ-W1-3
    Scenario: A scenario ID is defined once
      Given two scenarios that share an ID
      When the gate runs
      Then it fails and names both places

    @WQ-W1-4
    Scenario: A spec states its intent and its plan
      Given a feature without the "In order to / As a / I want" intent or without its plan link
      When the gate runs
      Then it fails and says which is missing

    @WQ-W1-5
    Scenario: A scenario specifies an action and its outcome
      Given a scenario with no When step or no Then step
      When the gate runs
      Then it fails and asks for the missing step

  Rule: W2 - someone other than the author verifies

    @WQ-W2-1
    Scenario: The verifier cannot change what it verifies
      Given the verifier subagent's definition
      When its tools are listed
      Then none of them can edit files

    @WQ-W2-2 @manual
    Scenario: The verifier reports every scenario of a slice
      The report's correctness is model behavior; it is reviewed on the first real slice.
      Given an implemented slice
      When the verifier runs
      Then it reports each scenario as met, not met, or weak, with the proof it ran

  Rule: W3 - changed lines are tested

    @WQ-W3-1
    Scenario: An untested changed line fails the diff-coverage gate
      Given a change whose new line runs in no test
      When changed-line coverage is below 90%
      Then the gate fails and names the line

    @WQ-W3-2
    Scenario: Only executable source lines count
      Given a change to tests, deleted lines, blank lines, and a file no test loads
      When diff coverage is computed
      Then none of them count, and an untracked source file counts as wholly changed

  Rule: W4 - tests are protected

    @WQ-W4-1
    Scenario: Deleting the test of a live source fails
      Given a source file that still exists
      When its test file is deleted
      Then the integrity gate fails

    @WQ-W4-2
    Scenario: Dropping assertions while changing code fails unless a human allows it
      Given a change to source code
      When a test loses assertions in the same change
      Then the integrity gate fails
      But it passes when a human labels the pull request tests-reviewed

    @WQ-W4-3
    Scenario: Lowering a threshold fails
      Given the coverage, mutation, and lint thresholds on the base branch
      When a change lowers one of them
      Then the integrity gate fails and names it

    @WQ-W4-4
    Scenario: An agent cannot weaken a test while editing
      Given an agent editing a test or oracle file
      When the edit removes an assertion or skips a test
      Then the edit is blocked with the reason

    @WQ-W4-5
    Scenario: Strengthening a test is not blocked
      Given an agent editing files
      When the edit adds assertions or touches non-test code
      Then the edit goes through

    @WQ-W4-6
    Scenario: A human owns every quality threshold
      Given the files that set a quality threshold or gate
      When their owners are looked up
      Then each one requires the maintainer's approval

  Rule: W5 - tests catch wrong code

    @WQ-W5-1
    Scenario: Mutation testing targets the changed source
      Given a change to source, test, and documentation files
      When mutation targets are chosen
      Then only the changed source files outside the app index are mutated

    @WQ-W5-2
    Scenario: Weak tests fail the mutation gate
      Given changed source files
      When the mutation score falls below the break threshold
      Then the mutation gate fails

  Rule: W6 - the gates cannot be quietly removed

    @WQ-W6-1
    Scenario: Lowering the mutation floor fails the architecture check
      Given the mutation break threshold of 65
      When a change lowers it
      Then the architecture check fails

    @WQ-W6-2
    Scenario: Specs cannot quietly leave the gate
      Given the spec check wired into the gate
      When a change removes it, puts a spec outside specs/, or lists criteria in a plan
      Then the architecture check fails
