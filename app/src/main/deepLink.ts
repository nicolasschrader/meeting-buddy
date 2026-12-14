import { APP_SCHEME, deepLinkRoute, parseAppUrl, type LinkTarget } from '../shared/links'

/** a meetingbuddy:// address among a launch's arguments (Windows and Linux hand it over this way) */
export const deepLinkIn = (argv: readonly string[]) => argv.find((a) => a.toLowerCase().startsWith(`${APP_SCHEME}://`))

/**
 * meetingbuddy://meeting/<id>, …/note/<id>, …/person/<email> from a terminal or another app. An address can arrive
 * before the store and the window exist (the Mac opens the app with it): the last one waits until ready().
 * Anything that isn't one of these addresses, or names something that doesn't exist, opens nothing and raises no window.
 */
export function createDeepLinks(o: { open(route: string): void; exists(target: LinkTarget): boolean }) {
  let ready = false, waiting: string | undefined
  const receive = (url: string): boolean => {
    const target = parseAppUrl(url), route = deepLinkRoute(url)
    if (!target || !route) { console.info('APP', 'deep link refused'); return false }
    if (!ready) { waiting = url; return true }
    if (!o.exists(target)) { console.info('APP', 'deep link to nothing'); return false }
    o.open(route)
    return true
  }
  return {
    receive,
    ready() {
      ready = true
      if (waiting) { const url = waiting; waiting = undefined; receive(url) }
    },
  }
}
