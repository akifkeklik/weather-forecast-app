import type { DailyForecast, WeatherResponse } from "../types/weather";
import { ApiError, ErrorCodes } from "../utils/errors";

const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const FORECAST_DAYS = 5;

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function invalidResponse(): ApiError {
  return new ApiError(ErrorCodes.EMPTY_RESPONSE, 502, "The weather provider returned an invalid response.");
}

/** Calls Open-Meteo and maps provider failures to API errors. */
async function getJson(url: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(8000), cache: "no-store" });
  } catch {
    throw new ApiError(
      ErrorCodes.NETWORK_ERROR,
      502,
      "The weather provider could not be reached. Please try again later."
    );
  }

  if (!response.ok) {
    if (response.status === 429) {
      throw new ApiError(
        ErrorCodes.RATE_LIMITED,
        429,
        "The weather service is temporarily busy. Please try again later."
      );
    }
    throw new ApiError(ErrorCodes.API_ERROR, 502, "The weather provider returned an error. Please try again later.");
  }

  return response.json().catch(() => {
    throw invalidResponse();
  });
}

/** WMO weather codes as Open-Meteo reports them: a Turkish description and a condition group for the icon. */
const WMO: Record<number, [text: string, condition: string]> = {
  0: ["açık", "Clear"],
  1: ["az bulutlu", "Clear"],
  2: ["parçalı bulutlu", "Clouds"],
  3: ["kapalı", "Clouds"],
  45: ["sisli", "Mist"],
  48: ["kırağılı sis", "Mist"],
  51: ["hafif çisenti", "Drizzle"],
  53: ["çisenti", "Drizzle"],
  55: ["yoğun çisenti", "Drizzle"],
  56: ["dondurucu çisenti", "Drizzle"],
  57: ["yoğun dondurucu çisenti", "Drizzle"],
  61: ["hafif yağmur", "Rain"],
  63: ["yağmur", "Rain"],
  65: ["şiddetli yağmur", "Rain"],
  66: ["dondurucu yağmur", "Rain"],
  67: ["şiddetli dondurucu yağmur", "Rain"],
  71: ["hafif kar", "Snow"],
  73: ["kar", "Snow"],
  75: ["yoğun kar", "Snow"],
  77: ["kar taneleri", "Snow"],
  80: ["hafif sağanak", "Rain"],
  81: ["sağanak", "Rain"],
  82: ["şiddetli sağanak", "Rain"],
  85: ["hafif kar sağanağı", "Snow"],
  86: ["yoğun kar sağanağı", "Snow"],
  95: ["gök gürültülü fırtına", "Thunderstorm"],
  96: ["dolulu fırtına", "Thunderstorm"],
  99: ["şiddetli dolulu fırtına", "Thunderstorm"],
};

export function describeWeatherCode(code: unknown): { weatherText: string; condition: string } {
  const entry = isNumber(code) ? WMO[code] : undefined;
  return entry ? { weatherText: entry[0], condition: entry[1] } : { weatherText: "Bilinmiyor", condition: "Unknown" };
}

type Place = { name: string; latitude: number; longitude: number };

/** Finds the best-matching place for a city name, with its Turkish name. */
export async function geocode(city: string): Promise<Place> {
  const url = `${GEOCODING_URL}?name=${encodeURIComponent(city)}&count=1&language=tr&format=json`;
  const payload = (await getJson(url)) as { results?: Array<Record<string, unknown>> } | null;
  const place = payload?.results?.[0];
  if (!place) throw new ApiError(ErrorCodes.INVALID_CITY, 404, "City was not found.");
  if (typeof place.name !== "string" || !isNumber(place.latitude) || !isNumber(place.longitude)) {
    throw invalidResponse();
  }
  return { name: place.name, latitude: place.latitude, longitude: place.longitude };
}

type ForecastPayload = {
  current?: {
    time?: unknown;
    temperature_2m?: unknown;
    relative_humidity_2m?: unknown;
    wind_speed_10m?: unknown;
    weather_code?: unknown;
  };
  utc_offset_seconds?: unknown;
  daily?: {
    time?: unknown[];
    weather_code?: unknown[];
    temperature_2m_max?: unknown[];
    temperature_2m_min?: unknown[];
    precipitation_probability_max?: unknown[];
  };
};

/**
 * Current conditions and the next five days for one place. Daily lows and highs come from the provider's
 * hourly model data, so they are the real extremes of each day in the place's own time zone.
 */
export async function fetchWeather(place: Place): Promise<WeatherResponse> {
  const url =
    `${FORECAST_URL}?latitude=${place.latitude}&longitude=${place.longitude}` +
    "&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
    `&timezone=auto&forecast_days=${FORECAST_DAYS + 1}&wind_speed_unit=kmh`;
  const payload = (await getJson(url)) as ForecastPayload | null;

  const current = payload?.current;
  const offset = payload?.utc_offset_seconds;
  const temperature = current?.temperature_2m;
  const humidity = current?.relative_humidity_2m;
  const wind = current?.wind_speed_10m;
  if (
    typeof current?.time !== "string" ||
    !isNumber(offset) ||
    !isNumber(temperature) ||
    !isNumber(humidity) ||
    humidity < 0 ||
    humidity > 100 ||
    !isNumber(wind) ||
    wind < 0
  ) {
    throw invalidResponse();
  }

  // current.time is the place's local time without an offset; turn it into a real instant.
  const observed = Date.parse(`${current.time}:00Z`) - offset * 1000;
  if (!Number.isFinite(observed)) throw invalidResponse();

  return {
    city: place.name,
    temperature: Math.round(temperature),
    humidity: Math.round(humidity),
    windSpeed: Math.round(wind),
    observationTime: new Date(observed).toISOString(),
    weatherText: describeWeatherCode(current.weather_code).weatherText,
    forecast: toDailyForecast(payload?.daily, current.time.slice(0, 10)),
  };
}

/** The days after today, skipping any malformed row rather than hiding the whole forecast. */
export function toDailyForecast(daily: ForecastPayload["daily"], today: string): DailyForecast[] {
  const dates = Array.isArray(daily?.time) ? daily.time : [];
  const days: DailyForecast[] = [];
  dates.forEach((date, i) => {
    const max = daily?.temperature_2m_max?.[i];
    const min = daily?.temperature_2m_min?.[i];
    const rain = daily?.precipitation_probability_max?.[i];
    if (typeof date !== "string" || date <= today || !isNumber(max) || !isNumber(min)) return;
    days.push({
      date,
      min: Math.round(min),
      max: Math.round(max),
      precipitationChance: isNumber(rain) ? Math.round(rain) : 0,
      ...describeWeatherCode(daily?.weather_code?.[i]),
    });
  });
  return days.slice(0, FORECAST_DAYS);
}

export async function fetchWeatherByCity(city: string): Promise<WeatherResponse> {
  return fetchWeather(await geocode(city));
}
