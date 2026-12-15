import { useEffect, useRef, useState } from 'react'
import { t } from '../../../../shared/i18n'
import { retryToast, toasts } from '../../components/TrashToast'

const settingsRetried = new EventTarget()

/** A retry repeats the requested value, including after navigation. */
export function useSettingSave(actionId: string, refresh: () => void) {
  const [busy, setBusy] = useState(new Set<string>())
  const pending = useRef(new Set<string>())
  const mounted = useRef(true)
  // A toast survives navigation. Refresh the mounted panel if a previous instance retries.
  useEffect(() => {
    mounted.current = true
    settingsRetried.addEventListener(actionId, refresh)
    return () => {
      mounted.current = false
      settingsRetried.removeEventListener(actionId, refresh)
    }
  }, [actionId, refresh])
  const save = async (write: () => Promise<void>, retryId = actionId, retry = false) => {
    const id = retryId + '-error'
    if (pending.current.has(id)) return
    pending.current.add(id)
    setBusy(new Set(pending.current))
    toasts.close(id)
    try {
      await write()
      if (retry && !mounted.current) settingsRetried.dispatchEvent(new Event(actionId))
    }
    catch { retryToast(id, t("Couldn't save your changes"), retryId, () => save(write, retryId, true)) }
    finally {
      pending.current.delete(id)
      setBusy(new Set(pending.current))
    }
  }
  return { save, busy: (id: string) => busy.has(id + '-error') }
}
