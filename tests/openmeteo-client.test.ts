import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describeWeatherCode, fetchWeatherByCity, toDailyForecast } from "../lib/clients/openmeteo";

const fetchMock = vi.fn();

function reply(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

const izmir = { results: [{ name: "İzmir", latitude: 38.41, longitude: 27.14 }] };

const forecast = {
  utc_offset_seconds: 10_800,
  current: {
    time: "2026-11-28T22:15",
    temperature_2m: 10.4,
    relative_humidity_2m: 89,
    wind_speed_10m: 5.8,
    weather_code: 3,
  },
  daily: {
    time: ["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"],
    weather_code: [3, 3, 2, 61, 95, 71],
    temperature_2m_max: [19.2, 18.2, 14.1, 10, 10.4, 8.8],
    temperature_2m_min: [8.4, 8.4, 9.3, 7.2, 6.6, 5.1],
    precipitation_probability_max: [0, 3, 3, 28, 30, null],
  },
};

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchWeatherByCity", () => {
  it("geocodes the city in Turkish, then maps current weather and the next five days", async () => {
    fetchMock.mockReturnValueOnce(reply(200, izmir)).mockReturnValueOnce(reply(200, forecast));

    const data = await fetchWeatherByCity("izmir");

    expect(data).toMatchObject({
      city: "İzmir",
      temperature: 10,
      humidity: 89,
      windSpeed: 6,
      weatherText: "kapalı",
      // 22:15 in UTC+3
      observationTime: "2026-11-28T19:15:00.000Z",
    });
    expect(data.forecast.map((d) => d.date)).toEqual([
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
    ]);
    expect(data.forecast[0]).toEqual({
      date: "2026-11-29",
      min: 8,
      max: 18,
      precipitationChance: 3,
      weatherText: "kapalı",
      condition: "Clouds",
    });
    expect(data.forecast[4]).toMatchObject({ condition: "Snow", precipitationChance: 0 });

    const geo = String(fetchMock.mock.calls[0][0]);
    expect(geo).toContain("name=izmir");
    expect(geo).toContain("language=tr");
    const url = String(fetchMock.mock.calls[1][0]);
    expect(url).toContain("latitude=38.41&longitude=27.14");
    expect(url).toContain("timezone=auto");
  });

  it("answers 404 for an unknown city without asking for a forecast", async () => {
    fetchMock.mockReturnValueOnce(reply(200, { generationtime_ms: 0.2 }));
    await expect(fetchWeatherByCity("Nowhereville")).rejects.toMatchObject({ statusCode: 404, code: "INVALID_CITY" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps provider statuses and network failures to safe errors", async () => {
    fetchMock.mockReturnValueOnce(reply(429, {}));
    await expect(fetchWeatherByCity("Paris")).rejects.toMatchObject({ statusCode: 429 });

    fetchMock.mockReturnValueOnce(reply(500, { reason: "boom" }));
    await expect(fetchWeatherByCity("Paris")).rejects.toMatchObject({ statusCode: 502, code: "API_ERROR" });

    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(fetchWeatherByCity("Paris")).rejects.toMatchObject({ statusCode: 502, code: "NETWORK_ERROR" });
  });

  it("rejects an impossible payload", async () => {
    fetchMock
      .mockReturnValueOnce(reply(200, izmir))
      .mockReturnValueOnce(reply(200, { ...forecast, current: { ...forecast.current, relative_humidity_2m: 140 } }));
    await expect(fetchWeatherByCity("İzmir")).rejects.toMatchObject({ code: "EMPTY_RESPONSE" });
  });
});

describe("toDailyForecast", () => {
  it("skips today and malformed days instead of failing the whole forecast", () => {
    const days = toDailyForecast(
      {
        time: ["2026-11-28", "2026-11-29", "2026-11-30"],
        weather_code: [0, 0, 0],
        temperature_2m_max: [10, "bad", 12],
        temperature_2m_min: [1, 2, 3],
      },
      "2026-11-28"
    );
    expect(days).toEqual([
      { date: "2026-11-30", min: 3, max: 12, precipitationChance: 0, weatherText: "açık", condition: "Clear" },
    ]);
  });

  it("returns nothing when the provider sent no days", () => {
    expect(toDailyForecast(undefined, "2026-11-28")).toEqual([]);
  });
});

describe("describeWeatherCode", () => {
  it("knows rain and storms, and falls back for unknown codes", () => {
    expect(describeWeatherCode(63)).toEqual({ weatherText: "yağmur", condition: "Rain" });
    expect(describeWeatherCode(95).condition).toBe("Thunderstorm");
    expect(describeWeatherCode(42)).toEqual({ weatherText: "Bilinmiyor", condition: "Unknown" });
  });
});
