import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'

/** The sidebar's width, dragged at its edge and kept for the next visit. */
// 231: the reference shell's 195px rows between two 18px margins
export const SIDEBAR_WIDTH = { min: 180, max: 320, initial: 231, step: 16 } as const

const sidebarWidthKey = 'workspace.sidebarWidth'

export const clampSidebarWidth = (width: number): number =>
  Math.round(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, width)))

// Leave room for the toolbar, including the native caption buttons in smaller windows.
const availableWidth = () => clampSidebarWidth((globalThis.window?.innerWidth ?? Infinity) - 480)

export function readSidebarWidth(): number {
  try {
    const saved = Number(window.localStorage.getItem(sidebarWidthKey))
    return Number.isFinite(saved) && saved > 0 ? clampSidebarWidth(saved) : SIDEBAR_WIDTH.initial
  } catch { return SIDEBAR_WIDTH.initial }
}
export function saveSidebarWidth(width: number) {
  try { window.localStorage.setItem(sidebarWidthKey, String(clampSidebarWidth(width))) } catch { /* The width still holds for this visit. */ }
}

/** The width a key on the splitter asks for; undefined for keys it doesn't use. Left and right swap in right-to-left. */
export function sidebarWidthForKey(width: number, key: string, rtl: boolean): number | undefined {
  const wider = rtl ? 'ArrowLeft' : 'ArrowRight', narrower = rtl ? 'ArrowRight' : 'ArrowLeft'
  if (key === wider) return clampSidebarWidth(width + SIDEBAR_WIDTH.step)
  if (key === narrower) return clampSidebarWidth(width - SIDEBAR_WIDTH.step)
  if (key === 'Home') return SIDEBAR_WIDTH.min
  if (key === 'End') return SIDEBAR_WIDTH.max
  return undefined
}

export function useSidebarWidth(collapsed: boolean) {
  const [preferred, setPreferred] = useState(readSidebarWidth)
  const [max, setMax] = useState(availableWidth)
  const width = Math.min(preferred, max)
  const gap = useRef<HTMLDivElement>(null)
  const finishDrag = useRef<(() => void) | null>(null)
  // Removing a captured element sends lostpointercapture to the document.
  useLayoutEffect(() => () => finishDrag.current?.(), [collapsed])
  useEffect(() => {
    const resize = () => { finishDrag.current?.(); setMax(availableWidth()) }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])

  const commit = (next: number) => {
    if (next === preferred) return
    setPreferred(next)
    saveSidebarWidth(next)
  }
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const track = gap.current
    if (!track || !event.isPrimary || event.button !== 0 || finishDrag.current) return
    const edge = event.currentTarget
    const { pointerId, clientX } = event
    const direction = edge.matches(':dir(rtl)') ? -1 : 1
    let liveWidth = width
    const listeners = new AbortController()
    const options = { signal: listeners.signal }
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return
      const next = Math.min(max, clampSidebarWidth(width + (pointer.clientX - clientX) * direction))
      if (next === liveWidth) return
      liveWidth = next
      track.style.setProperty('--sidebar-width', `${next}px`)
      edge.ariaValueNow = String(next)
    }
    const finish = () => {
      listeners.abort()
      finishDrag.current = null
      if (edge.hasPointerCapture(pointerId)) edge.releasePointerCapture(pointerId)
      delete track.dataset.resizing
      if (liveWidth !== width) commit(liveWidth)
    }
    const end = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return
      if (pointer.type === 'pointerup') move(pointer)
      finish()
    }
    event.preventDefault()
    edge.focus({ preventScroll: true })
    edge.setPointerCapture(pointerId)
    track.dataset.resizing = ''
    finishDrag.current = finish
    edge.addEventListener('pointermove', move, options)
    edge.addEventListener('pointerup', end, options)
    edge.addEventListener('lostpointercapture', end, options)
    window.addEventListener('blur', finish, options)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (finishDrag.current || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const next = sidebarWidthForKey(width, event.key, event.currentTarget.matches(':dir(rtl)'))
    if (next === undefined) return
    event.preventDefault()
    const bounded = Math.min(max, next)
    if (bounded !== width) commit(bounded)
  }
  return { gap, width, max, separator: { onPointerDown, onKeyDown } }
}
