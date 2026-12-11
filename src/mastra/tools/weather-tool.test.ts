import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { weatherTool } from "./weather-tool";

const routes: Record<string, unknown> = {
  "geocoding-api": { results: [{ latitude: 52.52, longitude: 13.41, name: "Berlin" }] },
  "api.open-meteo.com": {
    current: {
      temperature_2m: 21.5,
      apparent_temperature: 20,
      relative_humidity_2m: 40,
      wind_speed_10m: 12,
      wind_gusts_10m: 25,
      weather_code: 2,
    },
  },
};

async function fakeFetch(input: string | URL | Request): Promise<Response> {
  const url = input instanceof Request ? input.url : input.toString();
  const key = Object.keys(routes).find((k) => url.includes(k));
  return key !== undefined
    ? Response.json(routes[key])
    : new Response("unexpected URL", { status: 500 });
}

function stubOpenMeteo(): void {
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(fakeFetch, { preconnect: globalThis.fetch.preconnect }),
  );
}

afterEach(() => {
  mock.restore();
});

describe("weatherTool", () => {
  test("maps the location to current weather", async () => {
    stubOpenMeteo();
    const result = await weatherTool.execute?.({ location: "Berlin" });

    expect(result).toEqual({
      temperature: 21.5,
      feelsLike: 20,
      humidity: 40,
      windSpeed: 12,
      windGust: 25,
      conditions: "Partly cloudy",
      location: "Berlin",
    });
  });

  test("rejects input that violates its inputSchema without calling the API", async () => {
    const fetchSpy = spyOn(globalThis, "fetch");
    // @ts-expect-error -- deliberately invalid input to exercise schema validation
    const result = await weatherTool.execute?.({ location: 42 });

    expect(result).toMatchObject({ error: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
