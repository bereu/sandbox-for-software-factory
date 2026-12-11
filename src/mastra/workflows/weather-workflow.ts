import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { type Forecast, forecastSchema, getForecast } from "../../lib/open-meteo";
import { nonRetryable } from "../errors";

const citySchema = z.object({
  city: z.string().describe("The city to get the weather for"),
});

const activitiesSchema = z.object({
  activities: z.string(),
});

function buildActivitiesPrompt(forecast: Forecast): string {
  return `Based on the following weather forecast for ${forecast.location}, suggest appropriate activities:
      ${JSON.stringify(forecast, null, 2)}
      For each day in the forecast, structure your response exactly as follows:

      📅 [Day, Month Date, Year]
      ═══════════════════════════

      🌡️ WEATHER SUMMARY
      • Conditions: [brief description]
      • Temperature: [X°C/Y°F to A°C/B°F]
      • Precipitation: [X% chance]

      🌅 MORNING ACTIVITIES
      Outdoor:
      • [Activity Name] - [Brief description including specific location/route]
        Best timing: [specific time range]
        Note: [relevant weather consideration]

      🌞 AFTERNOON ACTIVITIES
      Outdoor:
      • [Activity Name] - [Brief description including specific location/route]
        Best timing: [specific time range]
        Note: [relevant weather consideration]

      🏠 INDOOR ALTERNATIVES
      • [Activity Name] - [Brief description including specific venue]
        Ideal for: [weather condition that would trigger this alternative]

      ⚠️ SPECIAL CONSIDERATIONS
      • [Any relevant weather warnings, UV index, wind conditions, etc.]

      Guidelines:
      - Suggest 2-3 time-specific outdoor activities per day
      - Include 1-2 indoor backup options
      - For precipitation >50%, lead with indoor activities
      - All activities must be specific to the location
      - Include specific venues, trails, or locations
      - Consider activity intensity based on temperature
      - Keep descriptions concise but informative

      Maintain this exact formatting for consistency, using the emoji and section headers as shown.`;
}

const fetchWeather = createStep({
  id: "fetch-weather",
  description: "Fetches weather forecast for a given city",
  inputSchema: citySchema,
  outputSchema: forecastSchema,
  retries: 2, // idempotent remote read (ADR BE-002)
  execute: async ({ inputData }) => getForecast(inputData.city).catch(nonRetryable),
});

const planActivities = createStep({
  id: "plan-activities",
  description: "Suggests activities based on weather conditions",
  inputSchema: forecastSchema,
  outputSchema: activitiesSchema,
  execute: async ({ inputData, mastra }) => {
    const agent = mastra.getAgent("weatherAgent");
    const response = await agent.stream([
      { role: "user", content: buildActivitiesPrompt(inputData) },
    ]);
    return { activities: await response.text }; // rejects when the stream errors (tested)
  },
});

export const weatherWorkflow = createWorkflow({
  id: "weather-workflow",
  inputSchema: citySchema,
  outputSchema: activitiesSchema,
  retryConfig: { attempts: 0, delay: 500 },
})
  .then(fetchWeather)
  .then(planActivities)
  .commit();
