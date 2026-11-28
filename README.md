<div align="center">

<img src="app/icon.svg" alt="Weather app icon" width="72" />

# Weather Forecast — Current Weather & Five-Day Forecast

**Current weather and a five-day forecast for any city, in Turkish.**

**[Live demo → weather-forecast-app-gamma-seven.vercel.app](https://weather-forecast-app-gamma-seven.vercel.app)**

[![Weather App CI](https://github.com/akifkeklik/weather-forecast-app/actions/workflows/ci.yml/badge.svg)](https://github.com/akifkeklik/weather-forecast-app/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)

<img src="docs/screenshots/desktop-light.png" alt="İzmir: current weather and a five-day forecast" width="100%" />

</div>

> **Project:** Weather Forecast, a Next.js portfolio project
> **Developer:** [Akif Keklik](https://github.com/akifkeklik)
> **Live demo:** https://weather-forecast-app-gamma-seven.vercel.app
> **Repo:** https://github.com/akifkeklik/weather-forecast-app

Weather Forecast is a **Next.js 16** and **strict TypeScript** app that shows the current weather and a **five-day forecast** for any city. The browser never talks to the weather provider: it calls one **server-side route** that validates the city, serves repeated searches from a **TTL + LRU cache**, merges simultaneous searches for the same city into **one provider call**, and turns provider failures into clear error codes. Data comes from **Open-Meteo**, so no API key is needed.

---

## At a glance

- Current temperature, condition, humidity, wind and observation time
- **Five-day forecast**: daily low and high, condition and chance of rain, by the **city's own calendar day**
- Server-side **cache** (TTL, 500 cities LRU) and **request coalescing**
- **8-second timeout** and mapped errors; raw provider messages never reach the browser
- Light and dark themes, phone layout
- **19 tests**, lint, type check and build on every pull request

<table>
<tr>
<td width="62%"><img src="docs/screenshots/desktop-dark.png" alt="Dark theme" /></td>
<td width="38%"><img src="docs/screenshots/phone.png" alt="Phone layout" /></td>
</tr>
</table>

<sub>Screenshots use sample data in place of a live API response. Weather data by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0).</sub>

---

## Tech stack

| Area | Technologies |
|---|---|
| App | Next.js 16 (App Router, route handlers), React 19, TypeScript (strict) |
| Styling | Tailwind CSS, light and dark themes |
| Data | Open-Meteo geocoding and forecast APIs |
| Quality | Vitest, ESLint (zero warnings), `tsc --noEmit`, GitHub Actions |
| Delivery | Vercel |

---

## Core features

### 1) Current weather
- Temperature, condition, humidity, wind and the time of the observation, with Turkish descriptions.

### 2) Five-day forecast
- Daily low and high, condition and chance of rain for the five days after today.
- Days are counted in the **city's time zone** (`timezone=auto`), so "tomorrow" is tomorrow where the city is. A malformed day is skipped, not fatal.

### 3) Fast, cheap repeat searches
- Results are cached on the server (default 30 minutes, at most 500 cities).
- Ten users searching "İzmir" at once make **one** provider call.

### 4) Clear errors
- Every failure becomes a known status code (see [API](#api)); the browser checks the response shape before showing it.

### 5) Responsive UI
- Light and dark themes, phone layout; a new search cancels the previous request so stale answers are ignored.

---

## Architecture

```mermaid
flowchart LR
    UI["Page · useWeather hook"] -- "GET /api/weather?city=" --> RH["Route handler"]
    RH --> SVC["Weather service<br/>validation · cache · coalescing"]
    SVC -- "1. city → coordinates" --> GEO["Open-Meteo geocoding"]
    SVC -- "2. current + daily forecast" --> OM["Open-Meteo forecast"]
```

### Main files
- **`app/page.tsx`**, **`app/components/`**: `SearchBar`, `WeatherCard`, `ForecastList`, theme toggle
- **`app/hooks/useWeather.ts`**: calls the API, cancels stale requests, validates the response
- **`app/api/weather/route.ts`**: the only endpoint the browser calls
- **`lib/services/weather.ts`**: validation, cache, coalescing, concurrency limit
- **`lib/clients/openmeteo.ts`**: geocoding, forecast, weather codes, provider error mapping
- **`lib/utils/`**: cache, error types, logger

| Decision | Why |
|---|---|
| Open-Meteo as the provider | Free, no API key, and daily lows and highs come from hourly national-weather-service models (ECMWF, DWD and others, best model per location). The earlier OpenWeather free plan only had 3-hour samples, which missed the real daily extremes by a degree or two. |
| The browser never calls the provider | It only talks to `/api/weather`, so caching, validation and error mapping happen once on the server. |
| Cache with TTL and LRU (500 cities) | Repeated searches do not cost provider calls. |
| Concurrent searches for one city share a request | At most 50 different cities in flight. |
| 8-second timeout, mapped errors | Provider failures become clear 4xx/5xx answers. |

---

## How a search works, step by step

`getWeatherByCity(city)` in `lib/services/weather.ts`:

1. **Validate:** an empty name, a name over 100 characters or one with control characters → **400**.
2. **Normalise:** the trimmed, lower-cased name is the cache key, so "İzmir" and "izmir " share an entry.
3. **Cache hit?** Return it immediately.
4. **Same city already in flight?** Wait for that request instead of starting a new one.
5. **Too many different cities in flight (50)?** → **503**, retry later.
6. **Ask Open-Meteo:** geocode the city to coordinates (unknown city → **404**), then fetch current weather and the daily forecast in the city's time zone, with an 8-second timeout.
7. **Map and store:** build the response with the five days after today, cache it, and remove the in-flight entry.

---

## API

`GET /api/weather?city=Izmir` returns current weather and `forecast`, the next five days.

| Status | Meaning |
|---|---|
| `200` | Weather returned |
| `400` | Missing or invalid city |
| `404` | City not found |
| `429` | Provider rate limit |
| `502` | Provider unreachable or invalid response |
| `503` | Too many different cities in flight; retry |

---

## Setup and running

### Requirements
- Node.js 24
- No API key: [Open-Meteo](https://open-meteo.com/) is free for non-commercial use

### Clone
```bash
git clone https://github.com/akifkeklik/weather-forecast-app.git
cd weather-forecast-app
```

### Configure (optional)
```bash
cp .env.example .env.local
```

| Variable | Default | Purpose |
|---|---|---|
| `WEATHER_CACHE_TTL_MINUTES` | `30` | Cache lifetime |
| `LOG_LEVEL` | `info` | `error`, `warn`, `info` or `debug` |

### Run
```bash
npm ci
npm run dev                  # http://localhost:3000
```

### Test
```bash
npm test && npm run lint && npm run typecheck && npm run build
```

19 tests on every pull request: the Open-Meteo client (geocoding, local time, the five days after today, weather
codes, status mapping, malformed data), cache expiry and eviction, request coalescing and the concurrency limit, and
the browser-side response check.

---

## Limits

> **Note:** The cache lives in one server process; several instances would need a shared cache such as Redis. No hourly view,
> no location search by coordinates, no accounts.

## License

[MIT](LICENSE) · Built by [Akif Keklik](https://github.com/akifkeklik)
