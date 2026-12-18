import { describe, expect, it } from 'vitest'
import { conditionOf, createWeather, WEATHER_CACHE_MS } from '../src/main/weather'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Open-Meteo, as far as weather.ts asks it */
function openMeteo(o: { fail?: 'offline' | 'geocode' | 'forecast' | 'nowhere' } = {}) {
  const urls: URL[] = []
  const request = (async (input: string | URL | Request) => {
    const url = new URL(String(input))
    urls.push(url)
    if (o.fail === 'offline') throw new TypeError('fetch failed')
    if (url.host === 'geocoding-api.open-meteo.com') {
      if (o.fail === 'geocode') return json({ error: true }, 500)
      return json(o.fail === 'nowhere' ? { generationtime_ms: 0.1 } : { results: [{ name: 'Berlin', latitude: 52.52, longitude: 13.41 }] })
    }
    if (o.fail === 'forecast') return json({ error: true, reason: 'bad' }, 400)
    return json({ current: { time: '2026-12-18T14:30', temperature_2m: 4.9, weather_code: 61 } })
  }) as typeof fetch
  return { urls, request }
}

describe('the weather', () => {
  it('asks nothing without a city', async () => {
    const m = openMeteo()
    expect(await createWeather({ city: () => '  ', request: m.request }).current()).toBeNull()
    expect(m.urls).toEqual([])
  })

  it('finds the city, reads the weather now there, and keeps it for 30 minutes', async () => {
    const m = openMeteo()
    let now = 1_000_000
    const weather = createWeather({ city: () => 'berlin', request: m.request, now: () => now })
    expect(await weather.current()).toEqual({ tempC: 4.9, condition: 'rain', label: 'Rain', city: 'Berlin' })
    expect(m.urls.map((u) => u.host)).toEqual(['geocoding-api.open-meteo.com', 'api.open-meteo.com'])
    expect(m.urls[0].searchParams.get('name')).toBe('berlin')
    expect(m.urls[1].searchParams.get('current')).toBe('temperature_2m,weather_code')
    now += WEATHER_CACHE_MS - 1
    await weather.current()
    expect(m.urls).toHaveLength(2)
    now += 1
    await weather.current()
    expect(m.urls).toHaveLength(4)
  })

  it('is null offline, on an error answer and for a city nobody knows; never throws', async () => {
    for (const fail of ['offline', 'geocode', 'forecast', 'nowhere'] as const) {
      expect(await createWeather({ city: () => 'Berlin', request: openMeteo({ fail }).request }).current()).toBeNull()
    }
  })

  it('maps WMO codes to the few conditions Today draws', () => {
    expect([0, 1, 2, 3, 45, 51, 63, 71, 80, 86, 95, 99].map(conditionOf))
      .toEqual(['clear', 'partly-cloudy', 'partly-cloudy', 'cloudy', 'cloudy', 'rain', 'rain', 'snow', 'rain', 'snow', 'storm', 'storm'])
  })
})
