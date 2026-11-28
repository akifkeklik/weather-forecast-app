import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WeatherResponse } from "../lib/types/weather";

vi.mock("../lib/clients/openmeteo", () => ({
  fetchWeatherByCity: vi.fn(),
}));

import { fetchWeatherByCity } from "../lib/clients/openmeteo";
import { getWeatherByCity } from "../lib/services/weather";
import { weatherCache } from "../lib/utils/cache";

const sampleResponse: WeatherResponse = {
  city: "Paris",
  temperature: 18,
  weatherText: "clear sky",
  humidity: 55,
  windSpeed: 12,
  observationTime: "2026-11-14T10:00:00.000Z",
  forecast: [],
};

describe("getWeatherByCity", () => {
  beforeEach(() => {
    weatherCache.clear();
    vi.clearAllMocks();
  });

  it("rejects empty, oversized, and control-character city names", async () => {
    await expect(getWeatherByCity("   ")).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(getWeatherByCity("x".repeat(101))).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(getWeatherByCity("Paris\nLondon")).rejects.toMatchObject({
      statusCode: 400,
    });

    expect(fetchWeatherByCity).not.toHaveBeenCalled();
  });

  it("reuses cached data for a normalized city name", async () => {
    vi.mocked(fetchWeatherByCity).mockResolvedValue(sampleResponse);

    const first = await getWeatherByCity("Paris");
    const second = await getWeatherByCity(" PARIS ");

    expect(first).toEqual(sampleResponse);
    expect(second).toEqual(sampleResponse);
    expect(fetchWeatherByCity).toHaveBeenCalledTimes(1);
  });

  it("coalesces concurrent requests for the same city", async () => {
    let resolveRequest!: (value: WeatherResponse) => void;
    vi.mocked(fetchWeatherByCity).mockImplementation(
      () => new Promise((resolve) => { resolveRequest = resolve; })
    );

    const first = getWeatherByCity("Paris");
    const second = getWeatherByCity("PARIS");

    expect(fetchWeatherByCity).toHaveBeenCalledTimes(1);

    resolveRequest(sampleResponse);
    await expect(Promise.all([first, second])).resolves.toEqual([
      sampleResponse,
      sampleResponse,
    ]);
  });

  it("rejects new distinct lookups when the concurrency limit is reached", async () => {
    const resolvers: Array<(value: WeatherResponse) => void> = [];
    vi.mocked(fetchWeatherByCity).mockImplementation(
      () => new Promise((resolve) => { resolvers.push(resolve); })
    );

    const pending = Array.from({ length: 50 }, (_, index) =>
      getWeatherByCity(`city-${index}`)
    );

    await expect(getWeatherByCity("overflow-city")).rejects.toMatchObject({
      statusCode: 503,
    });

    resolvers.forEach((resolve) => resolve(sampleResponse));
    await Promise.all(pending);
    expect(fetchWeatherByCity).toHaveBeenCalledTimes(50);
  });

  it("does not cache a failure, so the next search tries again", async () => {
    vi.mocked(fetchWeatherByCity).mockRejectedValueOnce(new Error("provider down"));
    vi.mocked(fetchWeatherByCity).mockResolvedValueOnce(sampleResponse);

    await expect(getWeatherByCity("Paris")).rejects.toThrow("provider down");
    await expect(getWeatherByCity("Paris")).resolves.toEqual(sampleResponse);
    expect(fetchWeatherByCity).toHaveBeenCalledTimes(2);
  });

  it("fails the whole lookup when current weather fails", async () => {
    vi.mocked(fetchWeatherByCity).mockRejectedValue(Object.assign(new Error("City was not found."), { statusCode: 404 }));
    await expect(getWeatherByCity("Nowhere")).rejects.toMatchObject({ statusCode: 404 });
  });
});
