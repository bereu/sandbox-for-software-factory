import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Agent } from "@mastra/core/agent";
import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { weatherWorkflow } from "./weather-workflow";

const ACTIVITIES = "Go for a walk in Tiergarten.";

const routes: Record<string, unknown> = {
  "geocoding-api": { results: [{ latitude: 52.52, longitude: 13.41, name: "Berlin" }] },
  "api.open-meteo.com": {
    current: { weather_code: 61 },
    hourly: { precipitation_probability: [10, 70], temperature_2m: [8, 15] },
  },
};

async function fakeFetch(input: string | URL | Request): Promise<Response> {
  const url = input instanceof Request ? input.url : input.toString();
  const key = Object.keys(routes).find((k) => url.includes(k));
  return key !== undefined
    ? Response.json(routes[key])
    : new Response("unexpected URL", { status: 500 });
}

type AgentModel = ConstructorParameters<typeof Agent>[0]["model"];

// Minimal AI SDK v2 model: streams a fixed text and records every prompt it receives.
function mockModel(prompts: unknown[], failStream = false): AgentModel {
  return {
    specificationVersion: "v2",
    provider: "test",
    modelId: "mock",
    supportedUrls: {},
    doGenerate: async () => ({
      content: [{ type: "text", text: ACTIVITIES }],
      finishReason: "stop",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      warnings: [],
    }),
    doStream: async (options) => {
      prompts.push(options.prompt);
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            if (failStream) {
              controller.enqueue({ type: "error", error: new Error("provider exploded") });
              controller.close();
              return;
            }
            controller.enqueue({ type: "text-start", id: "t" });
            controller.enqueue({ type: "text-delta", id: "t", delta: ACTIVITIES });
            controller.enqueue({ type: "text-end", id: "t" });
            controller.enqueue({
              type: "finish",
              finishReason: "stop",
              usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
            });
            controller.close();
          },
        }),
      };
    },
  };
}

// Hermetic Mastra: no storage files, no real model. The step resolves the agent by registry key.
function buildMastra(prompts: unknown[], failStream = false): Mastra {
  const model = mockModel(prompts, failStream);
  const weatherAgent = new Agent({
    id: "weather-agent",
    name: "Weather Agent",
    instructions: "test",
    model,
  });
  return new Mastra({
    agents: { weatherAgent },
    workflows: { weatherWorkflow },
    storage: new InMemoryStore(),
    logger: false,
  });
}

afterEach(() => {
  mock.restore();
});

describe("weatherWorkflow", () => {
  test("fetches the forecast and plans activities from it", async () => {
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(fakeFetch, { preconnect: globalThis.fetch.preconnect }),
    );
    const prompts: unknown[] = [];
    const run = await buildMastra(prompts).getWorkflow("weatherWorkflow").createRun();

    const result = await run.start({ inputData: { city: "Berlin" } });

    expect(result.status).toBe("success");
    expect(result.status === "success" && result.result).toEqual({ activities: ACTIVITIES });
    expect(JSON.stringify(prompts)).toContain("Slight rain");
  });

  test("fails without calling the model when the city is unknown", async () => {
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(async () => Response.json({}), { preconnect: globalThis.fetch.preconnect }),
    );
    const prompts: unknown[] = [];
    const run = await buildMastra(prompts).getWorkflow("weatherWorkflow").createRun();

    const result = await run.start({ inputData: { city: "Nowhere" } });

    expect(result.status).toBe("failed");
    expect(prompts).toEqual([]);
    expect(fetchSpy).toHaveBeenCalledTimes(1); // not_found is permanent: no retries
  });

  test("retries a transient Open-Meteo failure and then succeeds", async () => {
    let failures = 2;
    const flaky = async (input: string | URL | Request): Promise<Response> => {
      if (failures > 0) {
        failures -= 1;
        return new Response(null, { status: 503 });
      }
      return fakeFetch(input);
    };
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(flaky, { preconnect: globalThis.fetch.preconnect }),
    );
    const run = await buildMastra([]).getWorkflow("weatherWorkflow").createRun();

    const result = await run.start({ inputData: { city: "Berlin" } });

    expect(result.status).toBe("success");
    expect(failures).toBe(0);
  });

  test("fails the run when the model stream errors", async () => {
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(fakeFetch, { preconnect: globalThis.fetch.preconnect }),
    );
    const run = await buildMastra([], true).getWorkflow("weatherWorkflow").createRun();

    const result = await run.start({ inputData: { city: "Berlin" } });

    expect(result.status).toBe("failed");
  });
});
