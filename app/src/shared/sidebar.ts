/** The sidebar's pages that can be shown or hidden (Settings and onboarding); nothing is ever removed, only hidden */
export type SidebarItem = 'today' | 'upcoming' | 'calendar' | 'notes' | 'tasks' | 'meetings' | 'people' | 'ask' | 'favorites'
export type SidebarVisibility = Record<SidebarItem, boolean>
/** a sidebar page, as placed in the person's chosen order */
export type SidebarNavId = SidebarItem

export const SIDEBAR_ITEMS: readonly SidebarItem[] = ['today', 'upcoming', 'calendar', 'notes', 'tasks', 'meetings', 'people', 'ask', 'favorites']
export const DEFAULT_SIDEBAR_VISIBILITY: Readonly<SidebarVisibility> = {
  today: true, upcoming: false, calendar: true, notes: true, tasks: true, meetings: true, people: false, ask: true, favorites: false,
}
export const isSidebarItem = (v: unknown): v is SidebarItem => SIDEBAR_ITEMS.includes(v as SidebarItem)

/** what is saved (only the person's own choices), over the defaults */
export function sidebarVisibilityOf(saved: unknown): SidebarVisibility {
  const o = saved && typeof saved === 'object' ? saved as Record<string, unknown> : {}
  return Object.fromEntries(SIDEBAR_ITEMS.map((k) => [k, typeof o[k] === 'boolean' ? o[k] : DEFAULT_SIDEBAR_VISIBILITY[k]])) as SidebarVisibility
}

/** a patch from the window: only known items with true or false; undefined when nothing in it is one */
export function cleanSidebarPatch(raw: unknown): Partial<SidebarVisibility> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const entries = Object.entries(raw as Record<string, unknown>).filter(([k, v]) => isSidebarItem(k) && typeof v === 'boolean')
  return entries.length ? Object.fromEntries(entries) as Partial<SidebarVisibility> : undefined
}

/** the person's order: known pages once each, then any left out in SIDEBAR_ITEMS order, so no page is ever lost */
export function sidebarOrderOf(saved: unknown): SidebarNavId[] {
  const chosen = Array.isArray(saved) ? [...new Set(saved.filter(isSidebarItem))] : []
  return [...chosen, ...SIDEBAR_ITEMS.filter((k) => !chosen.includes(k))]
}
