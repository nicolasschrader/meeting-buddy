import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as catalog from '../src/main/catalog'
import bundled from '../../catalog/catalog.json'
import licenses from '../../catalog/licenses.json'

describe('the catalog', () => {
  it('is the one in this build: nothing is fetched at launch (new models come with app updates)', () => {
    expect(Object.keys(catalog).sort()).toEqual(['loadCatalog'])
    const cat = catalog.loadCatalog({ bundled, licenses })
    expect(cat.models).toHaveLength(bundled.models.length)
    expect(cat.asr.length).toBeGreaterThan(0)
  })
  it('a broken bundled catalog is a clear error', () => {
    expect(() => catalog.loadCatalog({ bundled: { version: 1, models: [] }, licenses })).toThrow(/Bundled catalog is invalid/)
  })
})

/** every file under a folder */
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]))

describe('network access', () => {
  it('only documented services make requests', () => {
    const src = join(__dirname, '../src')
    // files allowed to make requests: model downloads from the catalog's pinned URLs, whisper-server on 127.0.0.1
    // and the person's own calendar link (Windows and Linux), straight from this computer to their calendar provider
    // Granola import reads notes only on request, through the public API or the signed-in MCP connection.
    // proxyFetch carries the downloader's requests through the system proxy when one is set; it adds no destination.
    // contacts/crm.ts reads contacts from and writes notes to HubSpot (api.hubapi.com) or Attio (api.attio.com), only with the person's own token.
    // webhooks.ts posts only to the webhook URLs the person typed in (Settings, a workspace), never on its own.
    // api/server.ts only listens on 127.0.0.1 (node:http's server); it sends nothing out.
    // googleCalendar/ talks to oauth2.googleapis.com (sign-in, tokens) and www.googleapis.com (Calendar API) only once the person connected
    // Google Calendar (index.ts); oauth.ts's node:http server is the sign-in's loopback on 127.0.0.1.
    // teamSync/client.ts talks only to the team server the person typed in (and the presigned S3/R2 URLs it hands out), only once they connected one.
    // updates.ts (Electron's net) reads GitHub Releases, its API and, once one is connected, the team server's /v1/app/update; it downloads
    // a direct update's .dmg only from GitHub or that server's own origin (updateDirect.ts allowedDownload).
    // weather.ts asks Open-Meteo (geocoding-api.open-meteo.com, api.open-meteo.com) for the weather, only once the person typed a city (weatherCity).
    const allowed = new Set(['main/updates.ts', 'main/teamSync/client.ts', 'main/googleCalendar/index.ts', 'main/googleCalendar/oauth.ts', 'main/api/server.ts', 'main/webhooks.ts', 'main/downloader.ts', 'main/proxyFetch.ts', 'main/asr/server.ts', 'main/asr/transcribe.ts', 'main/calendarLink/get.ts', 'main/granola.ts', 'main/granolaMcp.ts', 'main/granolaOAuth.ts', 'main/contacts/crm.ts', 'main/weather.ts'])
    const calls = files(src).filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) => /(?<![.\w]|async )fetch\(|(\?\?|=) fetch\b|net\.request|from 'node:https?'|require\('https?'\)|new WebSocket|XMLHttpRequest|raw\.githubusercontent/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(src.length + 1).replaceAll('\\', '/'))
      // the home list pages through its own IPC call named fetch
      .filter((f) => f !== 'renderer/src/paging.ts')
    expect(calls.filter((f) => !allowed.has(f))).toEqual([])
  })
})
