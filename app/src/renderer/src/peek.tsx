import { createContext, useContext } from 'react'
import type { PeekTarget } from '../../shared/links'

/** Opens a meeting, note, task or person in the right panel beside the page; a window too narrow for the panel opens it in full */
export const PeekContext = createContext<(target: PeekTarget) => void>(() => {})
export const usePeek = () => useContext(PeekContext)

export const TranscriptJump = createContext<(id: string, ms: number, match?: string) => void>(() => {})
