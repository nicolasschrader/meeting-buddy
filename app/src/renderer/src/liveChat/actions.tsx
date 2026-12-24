import { createContext, useContext, useState, type ReactNode } from 'react'
import type { LiveChatError, LiveChatResult } from '../../../shared/liveChat'
import { t } from '../../../shared/i18n'
import { X } from '../components/Icons'

export function reason(error: LiveChatError) {
  switch (error) {
    case 'microphone': return t('Check your microphone and try again.')
    case 'other_server': return t('Different server. If this is your team, enter the six digits manually.')
    case 'other_team': return t('This code belongs to another team.')
    case 'removed': case 'wrong_code': return t('Check the code and enter it again.')
    case 'too_many_tries': case 'too_fast': return t('Too many requests. Try again later.')
    case 'file_too_large': case 'too_many_files': return t('10 files maximum, 10 MB each.')
    case 'recording_here': return t('Stop the recording first')
    case 'network': case 'not_connected': return t('Check your internet connection and try again.')
    case 'conflict': return t('Someone else made a change. Check the latest version.')
    case 'taken': case 'cannot_host': return t('Recording unavailable')
    case 'frozen': return t('Read only')
    case 'shielded': return t('Hidden for privacy')
    default: return t("Yogurt couldn't make that change. Try again.")
  }
}
type Run = <T>(action: Promise<LiveChatResult<T>>, handled?: (error: LiveChatError) => boolean) => Promise<T | undefined>
const Actions = createContext<Run>(async () => undefined)
export const useRun = () => useContext(Actions)
export function Feedback({ children }: { children: ReactNode }) {
  const [error, fail] = useState<LiveChatError>()
  const run: Run = async (action, handled) => {
    fail(undefined)
    try {
      const result = await action
      if (result.ok) return result.value
      if (!handled?.(result.error)) fail(result.error)
    } catch { fail('network') }
  }
  return <Actions.Provider value={run}>
    {error && <div role="alert" className="lc-strip">{reason(error)}
      {error === 'microphone' && <button onClick={() => void window.yogurt.permissions.open('mic')}>{t('Microphone access')}</button>}
      <button aria-label={t('Close')} onClick={() => fail(undefined)}><X /></button>
    </div>}
    {children}
  </Actions.Provider>
}
