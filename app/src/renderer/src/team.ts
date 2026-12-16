import { useState, useSyncExternalStore } from 'react'
import type { TeamResult, TeamStatus } from '../../shared/types'
import './team.css'

let status: TeamStatus | undefined
const listeners = new Set<() => void>()
let stop: (() => void) | undefined
export function publishStatus(next: TeamStatus) {
  status = next
  listeners.forEach(fn => fn())
}
function subscribe(fn: () => void) {
  const api = window.yogurt?.team
  if (!api) return () => {}
  listeners.add(fn)
  if (!stop) {
    let current = true
    const off = api.onChange(event => {
      if (event.type === 'status') { current = false; publishStatus(event.status) }
    })
    void api.status().then(value => { if (current) publishStatus(value) }, () => {})
    stop = () => { current = false; off(); status = undefined }
  }
  return () => {
    listeners.delete(fn)
    if (!listeners.size) { stop?.(); stop = undefined }
  }
}
export const useTeam = () => useSyncExternalStore(subscribe, () => status, () => undefined)
export async function result<T>(request: Promise<TeamResult<T>>) {
  const response = await request
  if (!response.ok) throw new Error(response.error.replaceAll('_', ' '))
  return response.value
}
export function useTeamAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(action: () => Promise<unknown>) {
    setBusy(true); setError('')
    try { await action() }
    catch (e) { setError(e instanceof Error ? e.message : 'Please try again.') }
    finally { setBusy(false) }
  }
  return { busy, error, run }
}
