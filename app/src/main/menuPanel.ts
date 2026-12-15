import { BrowserWindow, nativeTheme, screen, type Rectangle } from 'electron'
import { join } from 'node:path'
import { floatingType, floatOverFullScreen } from './float'

export const PANEL_WIDTH = 380, PANEL_HEIGHT = 560
const GAP = 6
/** a click on the icon that closed the panel (it took the focus away) must not open it again at once */
const REOPEN_GUARD_MS = 300

/**
 * Where the panel goes: centred under the menu bar icon (above it when the tray is at the bottom, as on Windows), kept
 * inside the work area of the icon's display. With no icon (a shortcut, or none on screen) the top right of the display.
 */
export function panelBounds(anchor: Rectangle | null, workArea: Rectangle): Rectangle {
  const width = Math.min(PANEL_WIDTH, workArea.width - 2 * GAP), height = Math.min(PANEL_HEIGHT, workArea.height - 2 * GAP)
  let x = workArea.x + workArea.width - width - GAP, y = workArea.y + GAP
  if (anchor && anchor.width > 0 && anchor.height > 0) {
    x = anchor.x + anchor.width / 2 - width / 2
    const atTop = anchor.y + anchor.height / 2 < workArea.y + workArea.height / 2
    y = atTop ? Math.max(workArea.y, anchor.y + anchor.height) + GAP : Math.min(workArea.y + workArea.height, anchor.y) - height - GAP
  }
  return {
    x: Math.round(Math.max(workArea.x + GAP, Math.min(workArea.x + workArea.width - width - GAP, x))),
    y: Math.round(Math.max(workArea.y, Math.min(workArea.y + workArea.height - height, y))), width, height,
  }
}

/**
 * The menu bar panel (renderer windows/MenuPanel.tsx): a frameless window under the tray icon that closes when it loses
 * focus. Made on first open and hidden after, so the app's first window is always the main one. Like the pill it floats
 * over full-screen apps and opens on the display the icon (or the pointer) is on. Test runs never show it: `open` is
 * what a test can see.
 */
export function createMenuPanel(d: { os: string; background: boolean; now?: () => number; /** a link out of the panel: the browser, never this window */ openExternal?(url: string): void }) {
  const now = d.now ?? Date.now
  let win: BrowserWindow | undefined
  let open = false, closedAt = -Infinity
  let tab: string | undefined
  const make = () => {
    const w = new BrowserWindow({
      width: PANEL_WIDTH, height: PANEL_HEIGHT, show: false, frame: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, acceptFirstMouse: true,
      // focusable, unlike the pill: the search field and the quick task take typing
      type: floatingType(d.os, 'panel'), title: '', backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#efeff1',
      webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: false, backgroundThrottling: false },
    })
    floatOverFullScreen(w)
    // the panel never leaves its page (it has the app's whole preload): links go to the browser, as from the main window
    w.webContents.setWindowOpenHandler(({ url }) => { d.openExternal?.(url); return { action: 'deny' } })
    w.webContents.on('will-navigate', (e, url) => { e.preventDefault(); d.openExternal?.(url) })
    w.on('blur', () => hide())
    w.on('closed', () => { win = undefined; open = false })
    const hash = 'panel'
    if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`)
    else void w.loadFile(join(__dirname, '../renderer/index.html'), { hash })
    return w
  }
  const hide = () => {
    if (!open) return
    open = false; closedAt = now()
    if (win && !win.isDestroyed()) win.webContents.send('panel:closed')
    if (win && !win.isDestroyed() && !d.background) win.hide()
  }
  /** opens under anchor (the tray icon's bounds), or where the pointer is; on a tab when one is given */
  const show = (anchor: Rectangle | null = null, on?: string) => {
    if (!win || win.isDestroyed()) win = make()
    const point = anchor && anchor.width > 0 ? { x: anchor.x + anchor.width / 2, y: anchor.y + anchor.height / 2 } : screen.getCursorScreenPoint()
    win.setBounds(panelBounds(anchor, screen.getDisplayNearestPoint(point).workArea))
    open = true
    if (on) { tab = on; win.webContents.send('panel:tab', on) }
    win.webContents.send('panel:opened')
    if (d.background) return
    win.show()
    win.focus()
  }
  return {
    show, hide,
    /** the icon's click: opens, or closes an open panel; the click that just closed it by taking focus does nothing */
    toggle(anchor: Rectangle | null = null) {
      if (open) hide()
      else if (now() - closedAt > REOPEN_GUARD_MS) show(anchor)
    },
    isOpen: () => open,
    /** the tab asked for when it opened (the window asks once it has loaded) */
    takeTab: () => { const v = tab; tab = undefined; return v },
    owns: (wc: Electron.WebContents) => !!win && !win.isDestroyed() && win.webContents === wc,
    send(channel: string, value?: unknown) { if (win && !win.isDestroyed()) win.webContents.send(channel, value) },
    window: () => win,
  }
}
