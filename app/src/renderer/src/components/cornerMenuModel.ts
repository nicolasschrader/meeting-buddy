import type { UpdateStatus } from '../../../shared/types'

/** Top to bottom. The corner button sits below the last item. */
export const cornerRows = ['shortcuts', 'settings', 'trash'] as const

export function restartState(status: UpdateStatus | undefined, recording: boolean) {
  if (status?.state !== 'ready' && !(status?.next && status.directDownloadUrl)) return 'hidden'
  return recording ? 'after-recording' : 'ready'
}

// Only published, stable versions identify a changelog release. Ignore build metadata.
function release(version?: string) { return version?.match(/^(\d+\.\d+\.\d+)(?:\+[\w.-]+)?$/)?.[1] }

export function newerRelease(candidate?: string, opened?: string | null) {
  const a = release(candidate), b = release(opened ?? undefined)
  return !!a && (!b || a.localeCompare(b, 'en', { numeric: true }) > 0)
}
