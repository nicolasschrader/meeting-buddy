import type { useLive } from '../../src/renderer/src/liveChat/context'
import { LIVE_CHAT_OFF } from '../../src/shared/liveChat'

const off: ReturnType<typeof useLive> = { codeOpen: false, toggleCode() {}, state: LIVE_CHAT_OFF, open() {}, close() {}, stopped: false, dismiss() {}, setGap() {} }
/** the live team chat turned off (its context's default), for tests that call a component without React, where useContext can't run */
export const useLiveOff = () => off
