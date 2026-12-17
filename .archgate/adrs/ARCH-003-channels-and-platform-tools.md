---
id: ARCH-003
title: Channels and Platform Tools
domain: architecture
rules: true
files:
  - "src/**"
---

# Channels and Platform Tools

## Context

The factory is a two-way, cross-platform chat (`OVERVIEW.md` §1): a user in Slack asks about a Linear issue, a user in Linear asks what was decided in a Slack thread, and either one can ask the agent to create or change something on another platform. Two different integration problems hide in that sentence:

- **Inbound**: receiving webhooks from Slack and Linear, verifying signatures, acknowledging within 5 s, streaming a reply into the right thread, and speaking Linear's Agent API (`AgentSessionEvent` `created`/`prompted`, `thought`/`action`/`elicitation`/`response`/`error` activities, the stop signal).
- **Outbound**: letting the agent read and write Linear, Slack, and GitHub as tools.

Pain points without a standard:

1. **Hand-rolled webhook handling**: signature checks, retries, dedup, and ack-first timing are easy to get subtly wrong, and Linear rejects agents that miss the 10 s first-activity window.
2. **Uncontrolled side effects**: an agent that can create issues, change issue state, or post to another channel without confirmation acts on other people's work on the strength of one possibly prompt-injected message.
3. **SDK calls scattered through tools**: platform clients called inline in `execute` cannot be unit-tested and duplicate pagination, error mapping, and retry settings ([ARCH-001](./ARCH-001-mastra-application-layout-on-bun.md), [BE-002](./BE-002-error-handling.md)).
4. **Conversation state read from editable text**: Linear comments can be edited after the fact; replaying them as history gives the agent a different conversation than the one that happened.

Alternatives considered:

- **Mastra Connect** (beta): managed connectors, but the tool surface is not under our control.
- **Linear/Slack hosted MCP servers**: no code to write, but per-user OAuth, an extra network hop, and harder to test hermetically. Revisit when per-user permissions are needed (`OVERVIEW.md` §7 Q4).
- **Custom webhook routes + raw REST calls**: full control, but re-implements everything in pain points 1 and 3.
- **Mastra Channels with Chat SDK adapters inbound, typed SDK clients wrapped as Mastra tools outbound** (chosen, `OVERVIEW.md` D2).

For sandbox-for-software-factory, chat replies and cross-platform actions are the product, not glue. The integration surface must be small, testable, and must not let a model change other people's work without a human saying yes. Related: [Runtime Topology: Service and Job](./ARCH-002-runtime-topology-service-and-job.md), [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md), [Error Handling](./BE-002-error-handling.md).

## Decision

**Inbound** MUST go through Mastra Channels with the Chat SDK adapters `@chat-adapter/slack` and `@chat-adapter/linear`, on the route `/api/agents/<id>/channels/<platform>/webhook`. Adapters own signature verification, ack-first handling, streaming replies, and approval cards. For Linear:

- A `thought` activity MUST be posted within 10 s of `AgentSessionEvent` `created`.
- Conversation history MUST be read from agent activities, not from editable comments.
- The stop signal MUST end the turn (and, for a task, be relayed to the runner's inbox, [ARCH-002](./ARCH-002-runtime-topology-service-and-job.md)).

**Outbound** platform actions MUST be Mastra tools that wrap typed SDK clients: `@linear/sdk`, `@slack/web-api`, `@octokit/app`.

- Each SDK is imported only from its folder in `src/lib/` (`src/lib/linear/`, `src/lib/slack/`, `src/lib/github/`) per [ARCH-001](./ARCH-001-mastra-application-layout-on-bun.md). Tools in `src/mastra/tools/` are thin wrappers with Zod `inputSchema`/`outputSchema` per [BE-001](./BE-001-mastra-boundary-schemas.md).
- A tool that writes to a platform on behalf of the user and affects other people — creating or updating an issue, changing issue state, posting to a different channel or thread, commenting, merging — MUST set `requireApproval: true`, which renders an approval card in the originating thread.
- Replying in the originating thread is the chat itself, not a tool, and needs no approval. Reads (search, get, thread history, CI status, code search) need no approval.
- Write tools are never retried automatically ([BE-002](./BE-002-error-handling.md)).

Conversation memory lives in Postgres ([DATA-001](./DATA-001-mastra-storage-on-postgres.md)), keyed by the platform thread, so a follow-up in the same thread keeps its context.

Scope: how messages enter and leave the factory and how the agent acts on Slack, Linear, and GitHub. Per-user OAuth and tenant installs (Phase 6) will amend this ADR.

## Do's and Don'ts

### Do

- **DO** register Slack and Linear through the agent's `channels.adapters` config, not a custom route.
- **DO** post the Linear `thought` activity before any model or tool call in a turn.
- **DO** put platform client code in `src/lib/{linear,slack,github}/` with L1 tests ([GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md)).
- **DO** name tools `<platform>-<verb>-<object>` (e.g. `linear-create-issue`, `slack-get-thread`), so the write verb is visible in the id.
- **DO** set `requireApproval: true` on every tool whose id contains a write verb (`create`, `update`, `delete`, `close`, `assign`, `merge`, `post`, `comment`, `transition`).
- **DO** return links (issue URL, PR URL) from write tools so the reply and Linear `externalUrls` can cite them.

### Don't

- **DON'T** verify Slack or Linear signatures by hand or add a second webhook route for the same platform.
- **DON'T** import `@linear/sdk`, `@slack/web-api`, or `@octokit/*` outside `src/lib/`.
- **DON'T** ship a write tool without `requireApproval: true`, or bypass it by calling the SDK from a read tool.
- **DON'T** rebuild conversation history from Linear comments.
- **DON'T** add a hosted MCP server or Mastra Connect for these platforms without amending this ADR.

## Consequences

### Positive

- **Little glue**: adapters handle signatures, ack, streaming, dedup, and approval cards.
- **Human in the loop for side effects**: no issue, state change, or cross-channel post happens without approval.
- **Testable integrations**: SDK wrappers in `src/lib/` run under `bun test` with stubbed clients.
- **Cross-platform by default**: any channel can reach any platform through the same tools.
- **Consistent errors**: SDK failures are classified once in `src/lib/` ([BE-002](./BE-002-error-handling.md)).

### Negative

- **Approval friction**: every write costs the user a click.
- **App-level permissions**: tools act with the app's token, not the user's, until per-user OAuth (§7 Q4).
- **Adapter coupling**: Chat SDK adapter releases can change behavior under us.

### Risks

- **A write tool is named without a write verb and escapes the approval rule.** **Mitigation:** the naming convention above plus manual review of every new tool's side effects; the rule's verb list grows when a new verb appears.
- **SDK internal retries break the one-retry-layer budget.** **Mitigation:** configure each SDK's retry setting when it is added, per `docs/design/error-handling.md` §6 ([BE-002](./BE-002-error-handling.md)).
- **Adapter upgrade changes ack timing and misses Linear's 10 s window.** **Mitigation:** `bun.lock` pins versions; Phase 2's demo checks the deadline on `dev` before promotion.

## Compliance and Enforcement

### Automated enforcement

- `ARCH-003-channels-and-platform-tools.rules.ts`:
  - `platform-sdks-in-lib-only`: `@linear/sdk`, `@slack/web-api`, and `@octokit/*` are imported only under `src/lib/`.
  - `write-tools-require-approval`: a `src/mastra/tools/*.ts` file declaring a tool `id` with a write verb also contains `requireApproval: true`.
- oxlint `archgate/require-io-schemas` ([BE-001](./BE-001-mastra-boundary-schemas.md)) covers tool schemas.

### Manual enforcement

Reviewers MUST verify that every new platform tool's side effects match its id, that write tools set `requireApproval: true`, and that Linear handling posts the first activity before slow work.

### Exceptions

Exceptions require lead architect approval, documented as a separate ADR.

## References

- [Runtime Topology: Service and Job](./ARCH-002-runtime-topology-service-and-job.md)
- [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md)
- [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md)
- [Error Handling](./BE-002-error-handling.md)
- [Mastra Storage on Postgres](./DATA-001-mastra-storage-on-postgres.md)
- `OVERVIEW.md`: §1, §3.1 (chat path), D2
- [Mastra Channels](https://mastra.ai/docs/capabilities/channels/overview) · [Slack channel](https://mastra.ai/docs/capabilities/channels/slack)
- [Linear agent interaction](https://linear.app/developers/agent-interaction) · [Linear agent best practices](https://linear.app/developers/agent-best-practices)
