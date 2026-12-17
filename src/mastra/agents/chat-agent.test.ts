import { describe, expect, test } from "bun:test";
import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { buildChatAgent } from "./chat-agent";

type ChatModel = Parameters<typeof buildChatAgent>[0];

const REPLY = "Noted.";
const USAGE = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };

// Minimal AI SDK v2 model: replies with fixed text and records every prompt it receives.
function mockModel(prompts: unknown[]): ChatModel {
  return {
    specificationVersion: "v2",
    provider: "test",
    modelId: "mock",
    supportedUrls: {},
    doGenerate: async (options) => {
      prompts.push(options.prompt);
      return {
        content: [{ type: "text", text: REPLY }],
        finishReason: "stop",
        usage: USAGE,
        warnings: [],
      };
    },
    doStream: async (options) => {
      prompts.push(options.prompt);
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            controller.enqueue({ type: "text-start", id: "t" });
            controller.enqueue({ type: "text-delta", id: "t", delta: REPLY });
            controller.enqueue({ type: "text-end", id: "t" });
            controller.enqueue({ type: "finish", finishReason: "stop", usage: USAGE });
            controller.close();
          },
        }),
      };
    },
  };
}

// Hermetic Mastra with the same registry key as src/mastra/index.ts (ADR ARCH-001, GEN-004).
function chatAgentWith(prompts: unknown[]) {
  const mastra = new Mastra({
    agents: { chatAgent: buildChatAgent(mockModel(prompts)) },
    storage: new InMemoryStore(),
    logger: false,
  });
  return mastra.getAgent("chatAgent");
}

describe("chatAgent", () => {
  test("sends its instructions and recalls earlier turns of the same thread", async () => {
    const prompts: unknown[] = [];
    const agent = chatAgentWith(prompts);
    const memory = { resource: "U123", thread: "slack:C1:1700000000.000100" };

    await agent.generate("ENG-123 is blocked on the API review.", { memory });
    const second = await agent.generate("What is blocking ENG-123?", { memory });

    expect(second.text).toBe(REPLY);
    expect(prompts).toHaveLength(2);
    expect(JSON.stringify(prompts[0])).toContain("software factory assistant");
    expect(JSON.stringify(prompts[1])).toContain("blocked on the API review");
  });

  test("does not leak one thread's history into another", async () => {
    const prompts: unknown[] = [];
    const agent = chatAgentWith(prompts);

    await agent.generate("ENG-123 is blocked on the API review.", {
      memory: { resource: "U123", thread: "thread-a" },
    });
    await agent.generate("Anything blocked?", { memory: { resource: "U123", thread: "thread-b" } });

    expect(prompts).toHaveLength(2);
    expect(JSON.stringify(prompts[1])).not.toContain("blocked on the API review");
  });
});
