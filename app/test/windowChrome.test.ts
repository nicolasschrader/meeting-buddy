import { expect, it } from 'vitest'
import { titleBarOverlay, windowChrome } from '../src/main/windowChrome'

it('a Mac keeps its inset traffic lights and native glass, exactly as before', () => {
  expect(windowChrome('darwin', false)).toEqual({ titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 28 }, backgroundColor: '#FFFFFF', vibrancy: 'under-window', visualEffectState: 'active' })
  expect(windowChrome('darwin', true)).toMatchObject({ backgroundColor: '#121213' })
})

it('Windows and Linux: no title or menu bar; the system draws its window buttons over the top right, in the sidebar colours', () => {
  for (const os of ['win32', 'linux']) {
    expect(windowChrome(os, false)).toEqual({ titleBarStyle: 'hidden', titleBarOverlay: { color: '#EDEDF0', symbolColor: '#1D1D20', height: 52 }, autoHideMenuBar: true, backgroundColor: '#EDEDF0' })
    expect(windowChrome(os, true)).toEqual({ titleBarStyle: 'hidden', titleBarOverlay: { color: '#09090A', symbolColor: '#F2F2F3', height: 52 }, autoHideMenuBar: true, backgroundColor: '#09090A' })
  }
  expect(titleBarOverlay(true)).toEqual({ color: '#09090A', symbolColor: '#F2F2F3', height: 52 })
})
