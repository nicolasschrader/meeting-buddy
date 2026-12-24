import { BrowserWindow, nativeTheme, screen } from 'electron'
import { join } from 'node:path'
import { LIVE_CHAT_HASH } from '../../shared/liveChat'
import { floatingType, floatOverFullScreen } from '../float'

/**
 * The detached chat: small, movable, above other apps and full-screen calls, and left out of screen captures where macOS
 * honours that (presentation.ts decides whether it has any content at all). Closing it puts the chat back in the sidebar.
 */
export function createLiveChatWindow(d: { os: string; background: boolean; openExternal(url: string): void; focused(): void; closed(): void }) {
  let win: BrowserWindow | undefined
  const make = () => {
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const width = 340, height = Math.min(480, workArea.height - 40)
    const w = new BrowserWindow({
      width, height, minWidth: 280, minHeight: 320, x: workArea.x + workArea.width - width - 20, y: workArea.y + 20,
      show: false, frame: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, acceptFirstMouse: true,
      type: floatingType(d.os, 'panel'), title: '', backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#ffffff',
      webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: false, backgroundThrottling: false },
    })
    // before it is ever on screen
    w.setContentProtection(true)
    floatOverFullScreen(w)
    w.webContents.setWindowOpenHandler(({ url }) => { d.openExternal(url); return { action: 'deny' } })
    w.webContents.on('will-navigate', (e, url) => { e.preventDefault(); d.openExternal(url) })
    w.on('focus', () => d.focused())
    w.on('closed', () => { if (win === w) { win = undefined; d.closed() } })
    if (!d.background) w.once('ready-to-show', () => { if (!w.isDestroyed()) w.show() })
    if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${LIVE_CHAT_HASH}`)
    else void w.loadFile(join(__dirname, '../renderer/index.html'), { hash: LIVE_CHAT_HASH })
    return w
  }
  return {
    open() { if (win && !win.isDestroyed()) { if (!d.background) win.show() } else win = make() },
    close() { const w = win; if (w && !w.isDestroyed()) w.destroy() },
    isOpen: () => !!win && !win.isDestroyed(),
    isFocused: () => !!win && !win.isDestroyed() && win.isVisible() && win.isFocused(),
    /** kept out of captures, as far as the system says */
    isProtected: () => !!win && !win.isDestroyed() && win.isContentProtected(),
    owns: (wc: unknown) => !!win && !win.isDestroyed() && win.webContents === wc,
    send(channel: string, v: unknown) { if (win && !win.isDestroyed()) win.webContents.send(channel, v) },
  }
}
