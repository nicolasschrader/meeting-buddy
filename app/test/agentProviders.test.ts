import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { claudeBinary, claudeEnv, codexBinary, createRoutedNotesModel } from '../src/main/agents'
import { modelsInUse } from '../src/main/models'
import { agentConfigSetting, localLlmEnabled, notesProviderSetting } from '../src/main/settings'
import { SetupController } from '../src/main/setup'
import type { NotesModel } from '../src/main/notes/model'
import type { Catalog, Hardware } from '@yogurt/picker'

const tempDirs: string[] = []
function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-agent-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

const tinyCatalog: Catalog = {
  version: 1,
  models: [
    {
      id: 'gemma-4-e4b',
      name: 'Gemma 4 E4B',
      family: 'gemma4',
      license: 'Apache-2.0',
      agentScore: 7,
      chatScore: 7,
      contextMax: 131072,
      minAppVersion: '0.1.0',
      addedAt: '2026-10-21',
      starter: true,
      builds: [
        {
          quant: 'Q4_0',
          url: 'https://example.com/gemma-4-e4b.gguf',
          sha256: 'FAKE',
          sizeGB: 5.15,
          paramsB: 8,
          activeParamsB: 4,
        },
      ],
    },
  ],
  asr: [
    {
      id: 'whisper-large-v3-turbo',
      name: 'Whisper Large v3 Turbo',
      license: 'MIT',
      url: 'https://example.com/whisper-turbo.bin',
      sha256: 'FAKE',
      bytes: 1000,
      sizeGB: 0.001,
      minMemGB: 4,
    },
  ],
  embedding: {
    id: 'embed-test',
    name: 'Embed Test',
    license: 'Apache-2.0',
    url: 'https://example.com/embed.gguf',
    sha256: 'FAKE',
    bytes: 500,
    dims: 384,
  },
  whisperCpp: { tag: 'v1.0.0', commit: '0000000' },
  whisperServer: { id: 'whisper-server', tag: 'v1.0.0', bundled: true },
}

const macHw: Hardware = {
  os: 'darwin',
  arch: 'arm64',
  cpuModel: 'Apple M3',
  totalRamGB: 16,
  freeDiskGB: 50,
  gpu: { kind: 'unified', name: 'Apple M3', vramGB: 12 },
}

describe('agent provider settings & helpers', () => {
  it('defaults to local provider and respects overrides', () => {
    expect(notesProviderSetting({})).toBe('local')
    expect(localLlmEnabled({})).toBe(true)
    expect(notesProviderSetting({ notesProvider: 'claude' })).toBe('claude')
    expect(localLlmEnabled({ notesProvider: 'claude' })).toBe(false)
    expect(notesProviderSetting({ notesProvider: 'codex' })).toBe('codex')
    expect(notesProviderSetting({ notesProvider: 'off' })).toBe('off')
    expect(agentConfigSetting({ agentProviders: { claude: { model: ' claude-sonnet-4-6 ', binaryPath: ' ~/.local/bin/claude ' } } }, 'claude')).toEqual({
      model: 'claude-sonnet-4-6',
      binaryPath: '~/.local/bin/claude',
    })
  })

  it('strips nested Claude session and Electron vars while preserving user identity', () => {
    const env = claudeEnv({
      PATH: '/usr/bin',
      CLAUDECODE: '1',
      CLAUDE_CODE_ENTRYPOINT: 'cli',
      CLAUDE_AGENT_SDK_VERSION: '1.0',
      CLAUDE_EFFORT: 'high',
      CLAUDE_PID: '1234',
      ELECTRON_RUN_AS_NODE: '1',
      KEEP_ME: 'yes',
    })
    expect(env.CLAUDECODE).toBeUndefined()
    expect(env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined()
    expect(env.CLAUDE_AGENT_SDK_VERSION).toBeUndefined()
    expect(env.CLAUDE_EFFORT).toBeUndefined()
    expect(env.CLAUDE_PID).toBeUndefined()
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(env.KEEP_ME).toBe('yes')
    expect(env.USER).toBeTruthy()
    expect(env.HOME).toBeTruthy()
  })

  it('expands home directory in binary overrides', () => {
    expect(claudeBinary({})).toBe('claude')
    expect(claudeBinary({ binaryPath: '~/bin/claude' })).toMatch(/\/bin\/claude$/)
    expect(codexBinary({})).toBe('codex')
    expect(codexBinary({ binaryPath: '/opt/homebrew/bin/codex' })).toBe('/opt/homebrew/bin/codex')
  })
})

describe('SetupController with optional local LLM', () => {
  it('skips downloading Gemma 4 and embedding models when localLlmEnabled is false', async () => {
    const modelsDir = makeTempDir()
    const downloadedUrls: string[] = []
    const setup = new SetupController({
      modelsDir,
      localLlmEnabled: () => false,
      getHardware: async () => macHw,
      getCatalog: async () => tinyCatalog,
      sha256Override: 'FAKE',
      download: {
        freeDiskGB: async () => 12, // enough for ASR + headroom, NOT enough for 5.15GB Gemma + 10GB headroom
        download: async (url, dir, fileName, onProgress) => {
          downloadedUrls.push(url)
          mkdirSync(dir, { recursive: true })
          writeFileSync(join(dir, fileName + '.part'), 'fake-model-bytes')
          onProgress({ fraction: 1, etaSec: 0 })
        },
        hashFile: async () => 'FAKE',
      },
    })

    await setup.start()
    await setup.idle()

    expect(setup.state.phase).toBe('ready')
    expect(setup.installed()?.asr).toContain('whisper-turbo.bin')
    expect(setup.installed()?.llm).toBeUndefined()
    expect(setup.installed()?.embed).toBeUndefined()
    expect(downloadedUrls).toEqual(['https://example.com/whisper-turbo.bin'])
  })

  it('releases local LLM models from modelsInUse when local LLM is disabled', () => {
    const installed = {
      asr: '/models/asr/whisper.bin',
      llm: '/models/llm/gemma-4-e4b.gguf',
      embed: '/models/embed/embed.gguf',
    }
    expect(modelsInUse(installed, undefined, true)).toContain('/models/llm/gemma-4-e4b.gguf')
    expect(modelsInUse(installed, undefined, false)).not.toContain('/models/llm/gemma-4-e4b.gguf')
    expect(modelsInUse(installed, undefined, false)).not.toContain('/models/embed/embed.gguf')
    expect(modelsInUse(installed, undefined, false)).toContain('/models/asr/whisper.bin')
  })
})

describe('createRoutedNotesModel', () => {
  it('routes to local, rejects when off, and returns SDK adapters for claude/codex', async () => {
    const localLlm = { contextSize: 8192, count: vi.fn(async () => [1]), chat: vi.fn(async () => 'local') }
    const local: NotesModel = {
      llm: vi.fn(async () => localLlm),
      unload: vi.fn(async () => {}),
      loaded: () => '/models/llm/gemma.gguf',
      needsLoad: () => true,
    }
    let current: 'local' | 'claude' | 'codex' | 'off' = 'local'
    const routed = createRoutedNotesModel({
      local,
      provider: () => current,
      config: () => ({}),
    })

    expect(await routed.llm()).toBe(localLlm)
    expect(routed.loaded()).toBe('/models/llm/gemma.gguf')
    expect(routed.needsLoad()).toBe(true)

    current = 'off'
    await expect(routed.llm()).rejects.toThrow(/turned off/i)
    expect(routed.loaded()).toBeUndefined()
    expect(routed.needsLoad()).toBe(false)

    current = 'claude'
    const claude = await routed.llm()
    expect(claude.contextSize).toBeGreaterThan(100_000)
    expect(await claude.count(['hello world'])).toEqual([3])

    current = 'codex'
    const codex = await routed.llm()
    expect(codex.contextSize).toBeGreaterThan(100_000)
    expect(await codex.count(['hello world'])).toEqual([3])
  })
})
