# Trail Weather — Mountain Bike Conditions

Compare weather and trail conditions across 2-4 locations side-by-side. Built for mountain bikers who need to know if trails are rideable.

## Features

- **Side-by-side comparison** of up to 4 locations
- **7-day precipitation history** with visual bar chart — see exactly when and how much it rained
- **Trail readiness indicator** — color-coded badge (Green/Yellow/Red) based on recent rainfall
- **7-day forecast** with high/low temps and precipitation probability
- **Temperature unit toggle** (°F / °C) saved to localStorage
- **Bookmark locations** for quick access across sessions
- **Responsive layout** — 1 column on mobile, 2 on tablet, up to 4 on desktop
- **No API key required** — uses the free Open-Meteo API

## Setup

Just open the file in a browser:

```
open index.html
```

Or use any static file server:

```
npx serve trail-weather
```

No build step, no dependencies, no API keys.

## Trail Readiness Logic

| Condition | Rating |
|-----------|--------|
| No rain in 7 days | **Green** — Send It! |
| No rain in 3+ days, total < 10mm | **Green** — Send It! |
| Rain 1-2 days ago, or 10-25mm total | **Yellow** — Caution, May Be Soft |
| Rain today/yesterday with > 5mm | **Red** — Too Muddy, Stay Off Trails |
| Over 25mm total in past 7 days | **Red** — Too Muddy, Stay Off Trails |

## API

This app uses [Open-Meteo](https://open-meteo.com/), a free and open-source weather API:

- **Geocoding**: `https://geocoding-api.open-meteo.com/v1/search`
- **Weather**: `https://api.open-meteo.com/v1/forecast` with `past_days=7`

No API key is needed. To swap in a different weather provider, modify the `fetchWeather()` and `processWeather()` functions in `js/app.js`.

## Tech Stack

Vanilla HTML, CSS, and JavaScript. No frameworks, no build tools, no dependencies.
