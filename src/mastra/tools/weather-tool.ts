import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { currentWeatherSchema, getCurrentWeather } from "../../lib/open-meteo";

export const weatherTool = createTool({
  id: "get-weather",
  description: "Get current weather for a location",
  inputSchema: z.object({
    location: z.string().describe("City name"),
  }),
  outputSchema: currentWeatherSchema,
  execute: async (inputData) => getCurrentWeather(inputData.location),
});
