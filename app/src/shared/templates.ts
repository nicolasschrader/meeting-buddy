/**
 * Summary templates (how a meeting's notes are shaped) and communication frameworks (pre-meeting checklists).
 * Built-ins live here; custom templates are kept in settings.json (templates:save). Template text goes to the model,
 * so it is never translated.
 */

export type SummaryTemplate = {
  id: string
  name: string
  /** one line for the picker */
  description: string
  /** the "## " sections the notes should have, in order (Timeline and Next steps are always added after them) */
  sections: string[]
  /** extra guidance for the model, one rule per line */
  guidance: string[]
  builtIn?: boolean
}

export type CommunicationFramework = {
  id: string
  name: string
  tagline: string
  sections: Array<{ title: string; prompts: string[] }>
}

/** Always written last, with these exact English headings, so tasks and the timeline can be read back out (tasks.ts). */
export const TIMELINE_HEADING = 'Timeline'
export const NEXT_STEPS_HEADING = 'Next steps'

export const DEFAULT_TEMPLATE_ID = 'standard'

export const SUMMARY_TEMPLATES: SummaryTemplate[] = [
  {
    id: 'standard', name: 'Standard', builtIn: true,
    description: 'Topics, decisions and who does what.',
    sections: [],
    guidance: ['One "## " section per topic, most important first.'],
  },
  {
    id: 'one-on-one', name: '1:1 check-in', builtIn: true,
    description: 'Wins, blockers, feedback (SBI) and growth.',
    sections: ['Check-in', 'Wins', 'Blockers', 'Feedback', 'Growth & goals'],
    guidance: [
      'Feedback uses Situation-Behavior-Impact: the situation, the observable behavior, and its impact, one bullet each part.',
      'Keep the tone supportive and specific; leave out anything said in confidence unless it was agreed to write it down.',
    ],
  },
  {
    id: 'sales', name: 'Sales discovery', builtIn: true,
    description: 'SPICED: situation, pain, impact, critical event, decision.',
    sections: ['Situation', 'Pain', 'Impact', 'Critical event', 'Decision process', 'Objections & risks'],
    guidance: [
      'Follow SPICED. Quote numbers (budget, seats, revenue, dates) exactly as said.',
      'Name the champion and the economic buyer when they were mentioned; never guess.',
    ],
  },
  {
    id: 'product-tech', name: 'Product & tech', builtIn: true,
    description: 'Decisions, architecture and DACI owners.',
    sections: ['Context', 'Decisions', 'Architecture & approach', 'Open questions', 'DACI'],
    guidance: [
      'Every decision gets its own bullet starting with "Decided:", with the reason.',
      'DACI lists the Driver, Approver, Contributors and Informed only for roles that were named.',
    ],
  },
  {
    id: 'user-interview', name: 'User interview', builtIn: true,
    description: 'The Mom Test: facts about their life, not opinions.',
    sections: ['About them', 'Current workflow', 'Pains & workarounds', 'Insights', 'Quotes'],
    guidance: [
      'Follow the Mom Test: past behavior and concrete facts over compliments, hypotheticals and future promises.',
      'Quotes are verbatim, attributed, and only what was actually said.',
    ],
  },
  {
    id: 'executive', name: 'Executive brief', builtIn: true,
    description: 'TL;DR, risks and asks, readable in 30 seconds.',
    sections: ['TL;DR', 'Key outcomes', 'Risks', 'Asks'],
    guidance: [
      'TL;DR is at most three bullets.',
      'Risks name the impact and, when said, the mitigation. Asks name who is asked and by when.',
    ],
  },
]

export const COMMUNICATION_FRAMEWORKS: CommunicationFramework[] = [
  {
    id: 'one-on-one', name: '1:1 check-in', tagline: 'Make the hour about them, not status.',
    sections: [
      { title: 'Agenda', prompts: ['What do they want to talk about first?', 'Anything carried over from last time?'] },
      { title: 'Problem', prompts: ['What is blocking them right now?', 'Situation, behavior, impact for any feedback you bring.'] },
      { title: 'Solution approaches', prompts: ['What have they tried?', 'What support would unblock them?'] },
      { title: 'What we need from attendees', prompts: ['Their honest read on workload and morale.', 'One goal for the next two weeks.'] },
    ],
  },
  {
    id: 'sales-discovery', name: 'Sales discovery', tagline: 'SPICED: earn the right to propose.',
    sections: [
      { title: 'Agenda', prompts: ['Confirm time and goals for the call.', 'Agree on what a good outcome is.'] },
      { title: 'Problem', prompts: ['Situation and current tools.', 'Pain: what breaks, how often, for whom.', 'Impact in numbers.'] },
      { title: 'Solution approaches', prompts: ['Critical event and timeline.', 'How they decide and who signs.'] },
      { title: 'What we need from attendees', prompts: ['Access to the economic buyer.', 'A concrete next meeting on the calendar.'] },
    ],
  },
  {
    id: 'product-alignment', name: 'Product alignment', tagline: 'Leave with a decision and an owner.',
    sections: [
      { title: 'Agenda', prompts: ['The one decision this meeting must make.', 'Context everyone needs first.'] },
      { title: 'Problem', prompts: ['User problem and evidence.', 'Constraints: time, tech, compliance.'] },
      { title: 'Solution approaches', prompts: ['Options with trade-offs.', 'Recommendation and why.'] },
      { title: 'What we need from attendees', prompts: ['DACI: driver, approver, contributors, informed.', 'Risks they see that we missed.'] },
    ],
  },
  {
    id: 'user-interview', name: 'User interview', tagline: 'The Mom Test: ask about their life, not your idea.',
    sections: [
      { title: 'Agenda', prompts: ['Thank them, set expectations, ask to record.'] },
      { title: 'Problem', prompts: ['Tell me about the last time this happened.', 'What did it cost you?'] },
      { title: 'Solution approaches', prompts: ['What have you tried? Why did it fall short?', 'Are you paying for anything today?'] },
      { title: 'What we need from attendees', prompts: ['Who else should we talk to?', 'Can we follow up in two weeks?'] },
    ],
  },
  {
    id: 'executive-brief', name: 'Executive brief', tagline: 'Lead with the answer, then the ask.',
    sections: [
      { title: 'Agenda', prompts: ['The headline in one sentence.'] },
      { title: 'Problem', prompts: ['What changed and why it matters now.'] },
      { title: 'Solution approaches', prompts: ['Recommended path, with one alternative.', 'Top risks and mitigations.'] },
      { title: 'What we need from attendees', prompts: ['The decision, budget or headcount you are asking for, and by when.'] },
    ],
  },
]

const text = (v: unknown, max: number) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined
const lines = (v: unknown, maxItems: number, max: number) => Array.isArray(v) ? v.flatMap((x) => text(x, max) ?? []).slice(0, maxItems) : []

/** A custom template from the window, cleaned; undefined when it has no id or name. Built-in ids can't be overwritten. */
export function cleanTemplate(v: unknown): SummaryTemplate | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const id = text(o.id, 64), name = text(o.name, 80)
  if (!id || !/^[\w-]+$/.test(id) || !name || SUMMARY_TEMPLATES.some((t) => t.id === id)) return undefined
  return { id, name, description: text(o.description, 200) ?? '', sections: lines(o.sections, 12, 80), guidance: lines(o.guidance, 12, 400) }
}

/** Built-ins first, then the person's own. */
export const allTemplates = (custom: SummaryTemplate[] = []): SummaryTemplate[] => [...SUMMARY_TEMPLATES, ...custom.filter((t) => !SUMMARY_TEMPLATES.some((b) => b.id === t.id))]

export const findTemplate = (id: string | null | undefined, custom: SummaryTemplate[] = []): SummaryTemplate | undefined =>
  id ? allTemplates(custom).find((t) => t.id === id) : undefined

/** The prompt lines a template adds after the default writing rules. */
export function templateInstructions(t: SummaryTemplate | undefined): string[] {
  if (!t || (t.id === DEFAULT_TEMPLATE_ID && !t.sections.length)) return []
  return [
    `- Template "${t.name}": ${t.description}`,
    ...(t.sections.length ? [`- Use these "## " sections, in this order, before Timeline and Next steps (leave one out only if nothing was said about it): ${t.sections.map((s) => JSON.stringify(s)).join(', ')}.`] : []),
    ...t.guidance.map((g) => `- ${g}`),
  ]
}
