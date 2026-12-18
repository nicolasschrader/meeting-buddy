import type { IdeationFramework } from '../../shared/ideation'

/**
 * Voice ideation: one person thinking out loud, summarised with a thinking framework instead of as a meeting (no
 * attendees, no "who will do what"). enhancePrompt hands over to ideationPrompt when the note is an ideation note, so
 * long recordings, streaming, titles and every notes provider work as they do for meetings.
 */

/** each framework's "## " sections, in order (English, so the window can find them in any language's notes) */
export const IDEATION_SECTIONS: Record<IdeationFramework, readonly string[]> = {
  brain_dump: ['Executive TL;DR', 'Core ideas & theses', 'Decisions in flight', 'Open questions', 'Next best step'],
  scamper: ['Substitute', 'Combine', 'Adapt', 'Modify', 'Put to another use', 'Eliminate', 'Reverse', 'Next best step'],
  first_principles: ['Stated assumptions', 'Fundamental truths', 'Rebuilt solution', 'Next best step'],
  prompt_forge: ['Reusable prompt', 'Placeholders'],
}

/** what goes under each section, framework by framework */
const GUIDE: Record<IdeationFramework, string[]> = {
  brain_dump: [
    '- "## Executive TL;DR": two or three sentences: what the idea is, why it matters, and where the thinking landed.',
    '- "## Core ideas & theses": one bullet per distinct idea or claim, stated as a crisp thesis ("Onboarding should start with the calendar, because …"), strongest first; supporting reasons as "  - " sub-bullets.',
    '- "## Decisions in flight": choices the speaker is leaning towards or weighing, each with the options and which way they lean. Say plainly when nothing was decided.',
    '- "## Open questions": what is still unknown or needs checking, each as a question.',
    '- "## Next best step": one concrete, verb-first action that would move the idea forward most, sized to do this week, with a one-line why.',
  ],
  scamper: [
    '- One section per SCAMPER lens, in this order: "## Substitute" (what could be swapped: parts, people, materials, rules), "## Combine" (what could be merged or bundled), "## Adapt" (what could be borrowed from elsewhere), "## Modify" (what could be magnified, minimised or changed in shape), "## Put to another use" (other users, markets or uses), "## Eliminate" (what could be removed or simplified), "## Reverse" (what could be flipped, reordered or turned inside out).',
    '- Under each lens, 1 to 3 "- " bullets: ideas the speaker said that fit it first, then your own sharp suggestions marked "(suggestion)". A lens with nothing useful says "- Nothing strong here." rather than padding.',
    '- "## Next best step": the single most promising SCAMPER idea to try first, as one verb-first action with a one-line why.',
  ],
  first_principles: [
    '- "## Stated assumptions": each belief the speaker took for granted, one per bullet, in their terms ("Users won\'t pay before they see value").',
    '- "## Fundamental truths": what remains when each assumption is broken down to what is actually known to be true (facts, constraints, physics, economics). Mark anything unverified as "(to verify)".',
    '- "## Rebuilt solution": a solution built up from those truths alone, as a few concrete bullets; note where it departs from the original idea and why.',
    '- "## Next best step": one verb-first action that tests the riskiest remaining assumption, with a one-line why.',
  ],
  prompt_forge: [
    // no code fence: tidyNotes drops fence lines, so the prompt is plain Markdown the person copies as the section
    '- "## Reusable prompt": a clean, self-contained prompt someone can copy into any AI assistant, as these labelled parts in order, each starting a new line: "**Role:**" (who the assistant should be), "**Goal:**" (the outcome wanted, in one or two sentences), "**Context:**" (the background the speaker gave, condensed to what the assistant needs), "**Constraints:**" (rules, limits, tone and what to avoid, as "- " bullets), "**Output format:**" (exactly what the answer should look like). No code block.',
    '- Write the prompt in the second person ("You are …"), concise and specific; turn rambling into crisp instructions and keep every concrete detail the speaker gave (names, numbers, examples).',
    '- Parts that change each time the prompt is reused become {{placeholders}} in double curly braces with a clear name, like {{target_audience}}.',
    '- "## Placeholders": one bullet per placeholder, as "- `{{name}}`: what to fill in, with an example". Leave the section out when there are none.',
  ],
}

export type IdeationPromptInput = {
  framework: IdeationFramework
  /** the transcript ("Name: words" a line), or notes on its parts for a long recording */
  transcript: string; parts?: boolean
  title: string; mine: string
  /** the language to write in (a summary language from Settings, or the recording's) */
  language: string
  spelling?: string
  /** a rewrite instruction, already formatted (enhance.ts rewriteInstruction) */
  rewrite?: string[]
}

/** how an ideation summary's prompt starts: the transcript first, exactly as the meeting prompt does (read-ahead keeps it) */
export function ideationPrompt(i: IdeationPromptInput, head: string): string {
  const mine = i.mine.trim()
  return [
    ...(i.parts
      ? ['You will summarise a long voice ideation session that just ended. Here are notes on each part of it, in order:', '<transcript>', i.transcript, '</transcript>']
      : [head + i.transcript, '</transcript>']),
    '',
    'This was not a meeting: it is one person (mostly "You") thinking out loud to develop an idea. Turn the raw, spoken thinking into a clear, structured write-up they can act on.',
    '',
    `Session: ${i.title || 'Untitled'}`,
    ...(mine ? ['', 'Notes they typed while thinking. Treat them as hints about what matters, not text to copy:', '<notes>', mine, '</notes>'] : []),
    '',
    'How to write it:',
    `- Write in ${i.language || 'the language most of the transcript is in'}, but keep the "## " headings below exactly as written, in English.`,
    ...(i.spelling ? [i.spelling] : []),
    '- Markdown only. Start right away with the first "## " section: no title, no introduction, nothing after the last section.',
    '- Use exactly these "## " sections, in this order:',
    ...GUIDE[i.framework],
    '- Tighten the spoken thinking: drop filler, repetition, false starts and tangents; keep every concrete detail (names, numbers, examples).',
    '- Keep what the speaker actually thinks apart from your suggestions; never present a suggestion as something they said. Never make up facts.',
    ...(i.rewrite ?? []),
  ].join('\n')
}
