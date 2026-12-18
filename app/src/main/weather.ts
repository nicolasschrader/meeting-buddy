/**
 * The weather now in the city the person typed (Settings' weatherCity), from Open-Meteo: its geocoding finds the city,
 * its forecast gives the temperature and WMO weather code. Nothing is asked without a city. No Electron here; the
 * requests go through the `request` given. null on anything that goes wrong: Today simply shows no weather.
 */

export type WeatherCondition = 'clear' | 'partly-cloudy' | 'cloudy' | 'rain' | 'snow' | 'storm'
/** label: the condition in English (the window may say it in its own words from condition); city: as Open-Meteo names it */
export type WeatherNow = { tempC: number; condition: WeatherCondition; label: string; city: string }

const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search'
const FORECAST = 'https://api.open-meteo.com/v1/forecast'
export const WEATHER_CACHE_MS = 30 * 60_000
export const WEATHER_TIMEOUT_MS = 4000

const LABELS: Record<WeatherCondition, string> = { clear: 'Clear', 'partly-cloudy': 'Partly cloudy', cloudy: 'Cloudy', rain: 'Rain', snow: 'Snow', storm: 'Thunderstorm' }

/** a WMO weather code (Open-Meteo's weather_code) as one of the few conditions Today draws; fog counts as cloudy */
export function conditionOf(code: number): WeatherCondition {
  if (code <= 0) return 'clear'
  if (code <= 2) return 'partly-cloudy'
  if (code <= 48) return 'cloudy'
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow'
  if (code >= 95) return 'storm'
  return 'rain'
}

export function createWeather(o: { city: () => string; request?: typeof fetch; now?: () => number }) {
  const request = o.request ?? fetch, now = o.now ?? Date.now
  let cached: { city: string; at: number; value: WeatherNow } | undefined
  return {
    async current(): Promise<WeatherNow | null> {
      const city = o.city().trim()
      if (!city) return null
      if (cached && cached.city === city && now() - cached.at < WEATHER_CACHE_MS) return cached.value
      try {
        const signal = AbortSignal.timeout(WEATHER_TIMEOUT_MS)
        const where = await request(`${GEOCODE}?${new URLSearchParams({ name: city, count: '1', language: 'en', format: 'json' })}`, { signal })
        if (!where.ok) return null
        const place = ((await where.json()) as { results?: Array<{ name?: unknown; latitude?: unknown; longitude?: unknown }> }).results?.[0]
        if (!place || typeof place.latitude !== 'number' || typeof place.longitude !== 'number') return null
        const r = await request(`${FORECAST}?${new URLSearchParams({ latitude: String(place.latitude), longitude: String(place.longitude), current: 'temperature_2m,weather_code' })}`, { signal })
        if (!r.ok) return null
        const c = ((await r.json()) as { current?: { temperature_2m?: unknown; weather_code?: unknown } }).current
        if (typeof c?.temperature_2m !== 'number' || typeof c.weather_code !== 'number') return null
        const condition = conditionOf(c.weather_code)
        const value: WeatherNow = { tempC: c.temperature_2m, condition, label: LABELS[condition], city: typeof place.name === 'string' && place.name ? place.name : city }
        cached = { city, at: now(), value }
        return value
      } catch {
        return null
      }
    },
  }
}
