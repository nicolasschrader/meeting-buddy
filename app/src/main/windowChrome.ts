import type { BrowserWindowConstructorOptions } from 'electron'

/** the toolbar's height: the window buttons off a Mac sit in it */
const TITLE_BAR_HEIGHT = 52

/** Windows and Linux: the system's window buttons, drawn in the colours of the bar under them (styles.css --chrome and --ink) */
export const titleBarOverlay = (dark: boolean) =>
  ({ ...(dark ? { color: '#09090A', symbolColor: '#F2F2F3' } : { color: '#EDEDF0', symbolColor: '#1D1D20' }), height: TITLE_BAR_HEIGHT })

/**
 * The main window's frame. A Mac: inset traffic lights over native glass, as always.
 * Windows and Linux: no title or menu bar, like the Mac; the window buttons over the top-right corner (Window Controls Overlay).
 */
export function windowChrome(os: string, dark: boolean): BrowserWindowConstructorOptions {
  if (os === 'darwin') {
    // Match the page (styles.css --bg) until first paint, then restore the native glass behind the chrome.
    return { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 28 }, backgroundColor: dark ? '#121213' : '#FFFFFF', vibrancy: 'under-window', visualEffectState: 'active' }
  }
  const overlay = titleBarOverlay(dark)
  return { titleBarStyle: 'hidden', titleBarOverlay: overlay, autoHideMenuBar: true, backgroundColor: overlay.color }
}
