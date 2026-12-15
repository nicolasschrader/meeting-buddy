import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ windows: [] as any[], cursor: { x: 0, y: 0 }, displays: [] as Array<{ workArea: { x: number; y: number; width: number; height: number } }> }))
vi.mock('electron', () => ({
  nativeTheme: { shouldUseDarkColors: false },
  screen: {
    getCursorScreenPoint: () => state.cursor,
    getDisplayNearestPoint: (p: { x: number; y: number }) => state.displays.find((d) => p.x >= d.workArea.x && p.x < d.workArea.x + d.workArea.width) ?? state.displays[0],
  },
  BrowserWindow: class {
    handlers: Record<string, () => void> = {}
    options: any
    bounds: any
    shown = 0; hidden = 0; focused = 0
    webContents = { send: vi.fn(), handlers: {} as Record<string, (...a: any[]) => void>, openHandler: undefined as any, on(event: string, fn: (...a: any[]) => void) { this.handlers[event] = fn }, setWindowOpenHandler(fn: any) { this.openHandler = fn } }
    constructor(options: any) { this.options = options; state.windows.push(this) }
    on(event: string, fn: () => void) { this.handlers[event] = fn }
    setAlwaysOnTop = vi.fn()
    setVisibleOnAllWorkspaces = vi.fn()
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})
    setBounds(b: any) { this.bounds = b }
    getBounds() { return this.bounds }
    isDestroyed() { return false }
    show() { this.shown++ }
    hide() { this.hidden++ }
    focus() { this.focused++ }
  },
}))
import { createMenuPanel, panelBounds, PANEL_HEIGHT, PANEL_WIDTH } from '../src/main/menuPanel'

const MAC = { x: 0, y: 25, width: 1512, height: 920 }
beforeEach(() => { state.windows = []; state.displays = [{ workArea: MAC }]; state.cursor = { x: 700, y: 400 } })

describe('where the panel opens', () => {
  it('sits centred under a Mac menu bar icon, 380 × 560', () => {
    expect(panelBounds({ x: 1200, y: 0, width: 24, height: 24 }, MAC)).toEqual({ x: 1022, y: 31, width: PANEL_WIDTH, height: PANEL_HEIGHT })
  })
  it('stays on screen for an icon near the edge', () => {
    expect(panelBounds({ x: 1490, y: 0, width: 22, height: 24 }, MAC).x).toBe(1512 - 380 - 6)
  })
  it('opens above a taskbar icon at the bottom (Windows)', () => {
    const area = { x: 0, y: 0, width: 1920, height: 1040 }
    expect(panelBounds({ x: 1700, y: 1044, width: 24, height: 32 }, area)).toEqual({ x: 1522, y: 1040 - 560 - 6, width: 380, height: 560 })
  })
  it('opens on a second display left of the main one', () => {
    const second = { x: -1920, y: 0, width: 1920, height: 1055 }
    const b = panelBounds({ x: -300, y: 0, width: 24, height: 25 }, second)
    expect(b.x).toBeLessThan(0)
    expect(b.x).toBeGreaterThanOrEqual(-1920)
    expect(b.y).toBe(31)
  })
  it('opens at the top right without an icon (the shortcut), and fits a small screen', () => {
    expect(panelBounds(null, MAC)).toEqual({ x: 1512 - 380 - 6, y: 31, width: 380, height: 560 })
    expect(panelBounds(null, { x: 0, y: 0, width: 800, height: 500 }).height).toBe(488)
  })
})

describe('the panel window', () => {
  it('never leaves its page: links open in the browser, new windows are refused', () => {
    const openExternal = vi.fn()
    const panel = createMenuPanel({ os: 'darwin', background: true, openExternal })
    panel.show(null)
    const wc = state.windows[0].webContents
    expect(wc.openHandler({ url: 'https://example.com' })).toEqual({ action: 'deny' })
    const e = { preventDefault: vi.fn() }
    wc.handlers['will-navigate'](e, 'https://evil.example')
    expect(e.preventDefault).toHaveBeenCalled()
    expect(openExternal.mock.calls).toEqual([['https://example.com'], ['https://evil.example']])
  })

  it('tells its page when it closes, so the Now clock stops reading', () => {
    const panel = createMenuPanel({ os: 'darwin', background: true })
    panel.show(null)
    panel.hide()
    expect(state.windows[0].webContents.send).toHaveBeenLastCalledWith('panel:closed')
  })

  it('is made on first open (never at launch), floats over full-screen apps and takes focus', () => {
    const panel = createMenuPanel({ os: 'darwin', background: false })
    expect(state.windows).toHaveLength(0)
    panel.toggle({ x: 1200, y: 0, width: 24, height: 24 })
    const w = state.windows[0]
    expect(w.options).toMatchObject({ frame: false, width: 380, height: 560, type: 'panel', skipTaskbar: true, show: false })
    expect(w.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    expect(w.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating')
    expect(w.shown).toBe(1); expect(w.focused).toBe(1)
    expect(panel.isOpen()).toBe(true)
  })

  it('closes when it loses focus, and the icon click that took the focus does not open it again', () => {
    let now = 1000
    const panel = createMenuPanel({ os: 'darwin', background: false, now: () => now })
    panel.toggle(null)
    const w = state.windows[0]
    w.handlers.blur()
    expect(panel.isOpen()).toBe(false)
    expect(w.hidden).toBe(1)
    now += 100
    panel.toggle(null)
    expect(panel.isOpen()).toBe(false)
    now += 500
    panel.toggle(null)
    expect(panel.isOpen()).toBe(true)
    expect(state.windows).toHaveLength(1)
    panel.toggle(null)
    expect(panel.isOpen()).toBe(false)
  })

  it('opens on the display the pointer is on when there is no icon', () => {
    state.displays = [{ workArea: MAC }, { workArea: { x: 1512, y: 0, width: 2560, height: 1415 } }]
    state.cursor = { x: 2500, y: 600 }
    const panel = createMenuPanel({ os: 'darwin', background: false })
    panel.show(null)
    expect(state.windows[0].bounds.x).toBe(1512 + 2560 - 380 - 6)
  })

  it('is a tool window off a Mac, and never shows itself in a test run', () => {
    const panel = createMenuPanel({ os: 'win32', background: true })
    panel.show(null, 'tasks')
    const w = state.windows[0]
    expect(w.options.type).toBe('toolbar')
    expect(w.shown).toBe(0)
    expect(panel.isOpen()).toBe(true)
    expect(w.webContents.send).toHaveBeenCalledWith('panel:tab', 'tasks')
    expect(panel.takeTab()).toBe('tasks')
    expect(panel.takeTab()).toBeUndefined()
  })
})
