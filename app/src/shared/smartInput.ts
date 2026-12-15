import type { ParsedResult } from 'chrono-node'
import { dateParsers } from './searchQuery'
import type { TaskPriority } from './types'

/**
 * A line typed into ⌘K read as a task: "Call Anna tomorrow 10:00 !! @anna" is "Call Anna", due tomorrow at ten, high
 * priority, for Anna. Dates and times are read in English and German (and the interface's language), with chrono as
 * shared/searchQuery.ts does; ! is medium priority, !! high; @word a person, #word a folder.
 */
export type SmartTask = {
  /** what is left once the date, time, priority, person and folder are taken out */
  title: string
  /** when it is due: with a time, or that day's local noon (as tasks keep a day without one) */
  dueAt?: number; hasDueTime?: true
  priority?: TaskPriority
  person?: string
  folder?: string
  /** whether anything besides words was found: only then does plain search offer it as a task */
  found: boolean
}

const PRIORITY = /(^|\s)(!{1,3})(?=\s|$)/u
const PERSON = /(^|\s)@([\p{L}\p{N}][\p{L}\p{N}._'-]*)/u
const FOLDER = /(^|\s)#([\p{L}\p{N}][\p{L}\p{N}_-]*)/u
/** words that only lead in to a date chrono leaves out: "by Friday", "at noon", "bis Freitag" */
const LEAD_IN = /(?:^|\s)(?:by|due|until|till|before|at|on|for|bis|ab|spätestens|vor|fällig|um|am|für)\s*$/iu

const cut = (text: string, start: number, end: number) => text.slice(0, start) + ' ' + text.slice(end)
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
/** "24.12." (a German day and month, no year) as "24. Dezember", which chrono reads; "1.2" and "18.2" stay numbers */
const dayMonth = (text: string) => text.replace(/(?<![\d.])(\d{1,2})\.(\d{1,2})\.(?!\d)/gu, (all, d: string, m: string) =>
  Number(d) >= 1 && Number(d) <= 31 && Number(m) >= 1 && Number(m) <= 12 ? `${Number(d)}. ${MONTHS[Number(m) - 1]}` : all)
/** chrono's times that are other numbers: "1:1" (a meeting), "10-12" (pages, a range) */
const notTime = (text: string) => /\d:\d(?!\d)/u.test(text) || /^\d{1,2}\s*[-–]\s*\d{1,2}$/u.test(text.trim())

export function parseSmartInput(line: string, { now = new Date(), language = 'en' }: { now?: Date; language?: string } = {}): SmartTask {
  let text = ` ${line} `
  const out: SmartTask = { title: '', found: false }
  const take = (re: RegExp, keep: (word: string) => void) => {
    const m = re.exec(text)
    if (!m) return
    keep(m[2])
    text = cut(text, m.index + m[1].length, m.index + m[0].length)
    out.found = true
  }
  take(PRIORITY, (marks) => { out.priority = marks.length === 1 ? 2 : 1 })
  take(PERSON, (name) => { out.person = name })
  take(FOLDER, (name) => { out.folder = name })

  const lang = language.toLowerCase().split('-')[0]
  const parsers = [...new Set([dateParsers[language.toLowerCase()] ?? dateParsers[lang], dateParsers.en, dateParsers.de].filter(Boolean))]
  // "20 Uhr" as "20:00 Uhr", so "24. Dezember 20 Uhr" is not the year 2020; a space at the end reads "morgen" as morning
  text = dayMonth(text.replace(/\s+/g, ' ').replace(/(?<![\d:.])(\d{1,2}) Uhr\b/giu, '$1:00 Uhr').trimEnd())
  let best: ParsedResult | undefined
  for (const parser of parsers) {
    for (const r of parser.parse(text, now, { forwardDate: true })) {
      const s = r.start
      if (!s.isCertain('day') && !s.isCertain('weekday') && !s.isCertain('hour')) continue
      // a bare weekday's two or three letters are often a word ("Do the dishes", "So viel"); with "on"/"am" or a time they are a date
      if (/^\p{L}{1,3}\.?$/u.test(r.text.trim()) || notTime(r.text)) continue
      if (!best || r.text.length > best.text.length) best = r
    }
  }
  if (best) {
    const s = best.start
    const day = s.date()
    if (s.isCertain('hour')) { out.dueAt = day.getTime(); out.hasDueTime = true }
    else out.dueAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12).getTime()
    let start = best.index
    const lead = LEAD_IN.exec(text.slice(0, start))
    if (lead) start = lead.index
    text = cut(text, start, best.index + best.text.length)
    out.found = true
  }
  out.title = text.replace(/\s+/g, ' ').trim().replace(/^[,;:–—-]\s*|\s*[,;:–—-]$/gu, '').trim()
  return out
}
