import { z } from "zod";
import { AppError, fetchOk } from "./errors";

const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";

const WEATHER_CONDITIONS: Readonly<Record<number, string>> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Foggy",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  56: "Light freezing drizzle",
  57: "Dense freezing drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  66: "Light freezing rain",
  67: "Heavy freezing rain",
  71: "Slight snow fall",
  73: "Moderate snow fall",
  75: "Heavy snow fall",
  77: "Snow grains",
  80: "Slight rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  85: "Slight snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with slight hail",
  99: "Thunderstorm with heavy hail",
};

const placeSchema = z.object({ latitude: z.number(), longitude: z.number(), name: z.string() });
const geocodingResponseSchema = z.object({ results: z.array(placeSchema).optional() });

const currentWeatherResponseSchema = z.object({
  current: z.object({
    temperature_2m: z.number(),
    apparent_temperature: z.number(),
    relative_humidity_2m: z.number(),
    wind_speed_10m: z.number(),
    wind_gusts_10m: z.number(),
    weather_code: z.number(),
  }),
});

const forecastResponseSchema = z.object({
  current: z.object({ weather_code: z.number() }),
  hourly: z.object({
    precipitation_probability: z.array(z.number()),
    temperature_2m: z.array(z.number()).min(1),
  }),
});

type Place = z.infer<typeof placeSchema>;

export const currentWeatherSchema = z.object({
  temperature: z.number(),
  feelsLike: z.number(),
  humidity: z.number(),
  windSpeed: z.number(),
  windGust: z.number(),
  conditions: z.string(),
  location: z.string(),
});
export type CurrentWeather = z.infer<typeof currentWeatherSchema>;

export const forecastSchema = z.object({
  date: z.string(),
  maxTemp: z.number(),
  minTemp: z.number(),
  precipitationChance: z.number(),
  condition: z.string(),
  location: z.string(),
});
export type Forecast = z.infer<typeof forecastSchema>;

export function describeWeatherCode(code: number): string {
  return WEATHER_CONDITIONS[code] ?? "Unknown";
}

async function fetchJson<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetchOk("Open-Meteo", url);
  return schema.parse(await response.json());
}

async function geocode(location: string): Promise<Place> {
  const query = new URLSearchParams({ name: location, count: "1" });
  const { results } = await fetchJson(
    `${GEOCODING_URL}?${query.toString()}`,
    geocodingResponseSchema,
  );
  const place = results?.[0];
  if (!place) {
    throw new AppError("not_found", `Location '${location}' not found`);
  }
  return place;
}

function forecastUrl(place: Place, params: Record<string, string>): string {
  const query = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    ...params,
  });
  return `${FORECAST_URL}?${query.toString()}`;
}

export async function getCurrentWeather(location: string): Promise<CurrentWeather> {
  const place = await geocode(location);
  const url = forecastUrl(place, {
    current:
      "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_gusts_10m,weather_code",
  });
  const { current } = await fetchJson(url, currentWeatherResponseSchema);
  return {
    temperature: current.temperature_2m,
    feelsLike: current.apparent_temperature,
    humidity: current.relative_humidity_2m,
    windSpeed: current.wind_speed_10m,
    windGust: current.wind_gusts_10m,
    conditions: describeWeatherCode(current.weather_code),
    location: place.name,
  };
}

export async function getForecast(city: string): Promise<Forecast> {
  const place = await geocode(city);
  const url = forecastUrl(place, {
    current: "precipitation,weather_code",
    hourly: "precipitation_probability,temperature_2m",
    timezone: "auto",
  });
  const { current, hourly } = await fetchJson(url, forecastResponseSchema);
  return {
    date: new Date().toISOString(),
    maxTemp: Math.max(...hourly.temperature_2m),
    minTemp: Math.min(...hourly.temperature_2m),
    precipitationChance: Math.max(0, ...hourly.precipitation_probability),
    condition: describeWeatherCode(current.weather_code),
    location: place.name,
  };
}
