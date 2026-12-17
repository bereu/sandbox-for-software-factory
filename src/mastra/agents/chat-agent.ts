import { Agent } from "@mastra/core/agent";
import { Memory } from "@mastra/memory";

type ChatModel = ConstructorParameters<typeof Agent>[0]["model"];

// Model choice is open (OVERVIEW.md §7 Q1); D10 moves it to Vertex AI via the model router.
const CHAT_MODEL = "openai/gpt-6.1-sol";

// Prompts live in git and are evaluated like code (ADR OBS-001).
const CHAT_INSTRUCTIONS = `You are the software factory assistant. People talk to you in Slack threads and Linear agent sessions, and you reply in the same thread.

How to answer:
- Answer in the language the user writes in. Keep replies short and specific; use lists for steps.
- Use the conversation history of this thread. Ask one clarifying question when a request is ambiguous.
- Report only what you actually did or read through a tool in this conversation. Never invent issue IDs, PR links, statuses, or decisions.
- When a request needs a platform action or repository work that none of your tools provides, say that you cannot do it yet and what the user can do instead.`;

/**
 * Builds the chat-path agent (ADR ARCH-002). The model is the only injected part, so
 * tests run the real instructions and memory wiring against a mock model (ADR GEN-004 L4).
 * Platform tools (ADR ARCH-003) and channel adapters are added here as they land.
 */
export function buildChatAgent(model: ChatModel): Agent {
  return new Agent({
    id: "chat-agent",
    name: "Chat Agent",
    instructions: CHAT_INSTRUCTIONS,
    model,
    // Inherits the Mastra instance storage: Postgres, keyed by thread (ADR ARCH-003, DATA-001).
    memory: new Memory(),
  });
}

export const chatAgent = buildChatAgent(CHAT_MODEL);
