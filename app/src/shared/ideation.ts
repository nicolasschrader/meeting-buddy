/** What a note is for: a meeting (the default when left out) or a voice ideation session thought out loud alone */
export type NoteKind = 'meeting' | 'ideation'
/** How an ideation note's summary is shaped (main/notes/ideation.ts) */
export type IdeationFramework = 'brain_dump' | 'scamper' | 'first_principles' | 'prompt_forge'

export const IDEATION_FRAMEWORKS: ReadonlyArray<{ id: IdeationFramework; label: string; description: string }> = [
  { id: 'brain_dump', label: 'Brain dump', description: 'A TL;DR, the core ideas, decisions in flight, open questions and the next best step.' },
  { id: 'scamper', label: 'SCAMPER', description: 'Substitute, Combine, Adapt, Modify, Put to another use, Eliminate, Reverse.' },
  { id: 'first_principles', label: 'First principles', description: 'Stated assumptions, the fundamental truths under them, and a solution rebuilt from those.' },
  { id: 'prompt_forge', label: 'Prompt forge', description: 'Turns the idea into a clean, reusable AI prompt: role, goal, context, constraints, output format.' },
]
export const DEFAULT_IDEATION_FRAMEWORK: IdeationFramework = 'brain_dump'

export const isNoteKind = (v: unknown): v is NoteKind => v === 'meeting' || v === 'ideation'
export const isIdeationFramework = (v: unknown): v is IdeationFramework => IDEATION_FRAMEWORKS.some((f) => f.id === v)
