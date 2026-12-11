import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { ZodError } from "zod";
import { describeWeatherCode, getCurrentWeather, getForecast } from "./open-meteo";

const BERLIN = { latitude: 52.52, longitude: 13.41, name: "Berlin" };

function mockFetch(routes: { geocoding: unknown; forecast: unknown; status?: number }): string[] {
  const calls: string[] = [];
  const fakeFetch = async (input: string | URL | Request): Promise<Response> => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push(url);
    const body = url.includes("geocoding-api") ? routes.geocoding : routes.forecast;
    return Response.json(body, { status: routes.status ?? 200 });
  };
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(fakeFetch, { preconnect: globalThis.fetch.preconnect }),
  );
  return calls;
}

afterEach(() => {
  mock.restore();
});

describe("getCurrentWeather", () => {
  test("maps Open-Meteo current weather to the tool output", async () => {
    const calls = mockFetch({
      geocoding: { results: [BERLIN] },
      forecast: {
        current: {
          temperature_2m: 21.5,
          apparent_temperature: 20,
          relative_humidity_2m: 40,
          wind_speed_10m: 12,
          wind_gusts_10m: 25,
          weather_code: 2,
        },
      },
    });

    expect(await getCurrentWeather("Berlin")).toEqual({
      temperature: 21.5,
      feelsLike: 20,
      humidity: 40,
      windSpeed: 12,
      windGust: 25,
      conditions: "Partly cloudy",
      location: "Berlin",
    });
    expect(calls[1]).toContain("latitude=52.52");
  });

  test("throws when the location is unknown", async () => {
    mockFetch({ geocoding: {}, forecast: {} });
    await expect(getCurrentWeather("Nowhere")).rejects.toMatchObject({
      kind: "not_found",
      message: "Location 'Nowhere' not found",
    });
  });

  test("throws on HTTP errors", async () => {
    mockFetch({ geocoding: {}, forecast: {}, status: 503 });
    await expect(getCurrentWeather("Berlin")).rejects.toMatchObject({
      kind: "unavailable",
      message: "Open-Meteo request failed with HTTP 503",
    });
  });

  test("rejects responses that do not match the schema", async () => {
    mockFetch({
      geocoding: { results: [BERLIN] },
      forecast: { current: { temperature_2m: "hot" } },
    });
    await expect(getCurrentWeather("Berlin")).rejects.toBeInstanceOf(ZodError);
  });
});

describe("getForecast", () => {
  test("aggregates hourly data into a daily forecast", async () => {
    mockFetch({
      geocoding: { results: [BERLIN] },
      forecast: {
        current: { weather_code: 61 },
        hourly: { precipitation_probability: [10, 70, 30], temperature_2m: [8, 15, 11] },
      },
    });

    expect(await getForecast("Berlin")).toMatchObject({
      maxTemp: 15,
      minTemp: 8,
      precipitationChance: 70,
      condition: "Slight rain",
      location: "Berlin",
    });
  });
});

describe("describeWeatherCode", () => {
  test("falls back to Unknown for unmapped codes", () => {
    expect(describeWeatherCode(1234)).toBe("Unknown");
  });
});
