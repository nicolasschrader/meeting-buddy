import { describe, expect, it } from 'vitest'
import { parseSmartInput } from '../src/shared/smartInput'

// Monday 14 December 2026, 9:00 local time
const now = new Date(2026, 11, 14, 9, 0)
/** a day alone is due at its local noon; with a time, at that time */
const on = (month: number, day: number, time?: string, year = 2026) => {
  const [h, m] = time ? time.split(':').map(Number) : [12, 0]
  return { dueAt: new Date(year, month - 1, day, h, m).getTime(), ...(time ? { hasDueTime: true } : {}) }
}
type Want = { title: string; due?: ReturnType<typeof on>; priority?: 1 | 2; person?: string; folder?: string }
const none = (title: string): Want => ({ title })

const english: [string, Want][] = [
  ['Call Anna tomorrow 10:00 !!', { title: 'Call Anna', due: on(12, 15, '10:00'), priority: 1 }],
  ['Email Bob on friday at 3pm', { title: 'Email Bob', due: on(12, 18, '15:00') }],
  ['Pay rent next monday', { title: 'Pay rent', due: on(12, 21) }],
  ['Review the deck in 2 days', { title: 'Review the deck', due: on(12, 16) }],
  ['Send invoice today', { title: 'Send invoice', due: on(12, 14) }],
  ['Draft agenda tomorrow', { title: 'Draft agenda', due: on(12, 15) }],
  ['Book flights by friday', { title: 'Book flights', due: on(12, 18) }],
  ['Prepare slides ! @maria', { title: 'Prepare slides', priority: 2, person: 'maria' }],
  ['Ship release !! #launch', { title: 'Ship release', priority: 1, folder: 'launch' }],
  ['Standup notes 9am tomorrow', { title: 'Standup notes', due: on(12, 15, '09:00') }],
  ['Call the bank at 4pm', { title: 'Call the bank', due: on(12, 14, '16:00') }],
  ['Lunch with Tom at noon', { title: 'Lunch with Tom', due: on(12, 14, '12:00') }],
  ['Renew passport March 3', { title: 'Renew passport', due: on(3, 3, undefined, 2027) }],
  ['Water plants tonight', { title: 'Water plants', due: on(12, 14) }],
  ['Quarterly review end of month', { title: 'Quarterly review', due: on(12, 31) }],
  ['Follow up in an hour', { title: 'Follow up', due: on(12, 14, '10:00') }],
  ['Plan offsite next week', { title: 'Plan offsite', due: on(12, 21) }],
  ['Fix login bug !!!', { title: 'Fix login bug', priority: 1 }],
  ['Wow !', { title: 'Wow', priority: 2 }],
  ['Ping @alex about the contract', { title: 'Ping about the contract', person: 'alex' }],
  ['Email @sam.lee tomorrow', { title: 'Email', due: on(12, 15), person: 'sam.lee' }],
  ['#ops rotate keys friday', { title: 'rotate keys', due: on(12, 18), folder: 'ops' }],
  ['Dentist fri 4pm', { title: 'Dentist', due: on(12, 18, '16:00') }],
  ['Submit report until tuesday', { title: 'Submit report', due: on(12, 15) }],
  ['Team retro on wednesday', { title: 'Team retro', due: on(12, 16) }],
  ['Check in at 9.15', { title: 'Check in', due: on(12, 14, '09:15') }],
  ['Gym at 7:30', { title: 'Gym', due: on(12, 15, '07:30') }],
  ['Call Lisa tomorrow at 10', { title: 'Call Lisa', due: on(12, 15, '10:00') }],
  ['Send the deck 12/24', { title: 'Send the deck', due: on(12, 24) }],
  ['Pick up kids at 5pm !', { title: 'Pick up kids', due: on(12, 14, '17:00'), priority: 2 }],
  ['Board meeting prep !! @ceo next monday 9am', { title: 'Board meeting prep', due: on(12, 21, '09:00'), priority: 1, person: 'ceo' }],
  ['Taxes due April 15', { title: 'Taxes', due: on(4, 15, undefined, 2027) }],
  ['Meet Jo in 3 days', { title: 'Meet Jo', due: on(12, 17) }],
  ['Order cake for saturday', { title: 'Order cake', due: on(12, 19) }],
  ['Sync with design thursday 2pm', { title: 'Sync with design', due: on(12, 17, '14:00') }],
  ['Invoice #acme !', { title: 'Invoice', priority: 2, folder: 'acme' }],
  ['Write blog post @me #blog tomorrow !!', { title: 'Write blog post', due: on(12, 15), priority: 1, person: 'me', folder: 'blog' }],
  ['Prepare demo today 17:00', { title: 'Prepare demo', due: on(12, 14, '17:00') }],
  ['Check backups at 23:00', { title: 'Check backups', due: on(12, 14, '23:00') }],
  ['Call Ben 16:30', { title: 'Call Ben', due: on(12, 14, '16:30') }],
  ['Rent !! ', { title: 'Rent', priority: 1 }],
  ['Update CV in 2 weeks', { title: 'Update CV', due: on(12, 28) }],
  ['Pay electricity bill on Dec 20', { title: 'Pay electricity bill', due: on(12, 20) }],
  ['Renew the lease sunday', { title: 'Renew the lease', due: on(12, 20) }],
  ['Weekly report friday 5pm !!', { title: 'Weekly report', due: on(12, 18, '17:00'), priority: 1 }],
  ['Ask @priya for feedback', { title: 'Ask for feedback', person: 'priya' }],
  // only words: plain search, never a task by itself
  ['Buy milk', none('Buy milk')],
  ['Call mom sat', none('Call mom sat')],
  ['Q3 planning', none('Q3 planning')],
  ['Read chapter 3', none('Read chapter 3')],
  ['Buy 2 apples', none('Buy 2 apples')],
  ['Version 2.1 release', none('Version 2.1 release')],
  ['Is this urgent!', none('Is this urgent!')],
  ['Renew domain', none('Renew domain')],
  ['Call Anna', none('Call Anna')],
  ['Clean desk', none('Clean desk')],
  ['Hello world', none('Hello world')],
  ['email@example.com check', none('email@example.com check')],
  ['C# training', none('C# training')],
  ['1:1 with Bob', none('1:1 with Bob')],
  ['Read chapter 10-12', none('Read chapter 10-12')],
  ['Prep 1:1 with Bob tomorrow', { title: 'Prep 1:1 with Bob', due: on(12, 15) }],
]

const german: [string, Want][] = [
  ['Anna anrufen morgen 10:00 !!', { title: 'Anna anrufen', due: on(12, 15, '10:00'), priority: 1 }],
  ['Bericht bis Freitag um 15 Uhr', { title: 'Bericht', due: on(12, 18, '15:00') }],
  ['übermorgen 9 Uhr Zahnarzt', { title: 'Zahnarzt', due: on(12, 16, '09:00') }],
  ['nächsten Montag Miete zahlen', { title: 'Miete zahlen', due: on(12, 21) }],
  ['am 3. Januar Steuer', { title: 'Steuer', due: on(1, 3, undefined, 2027) }],
  ['heute Abend Sport', { title: 'Sport', due: on(12, 14) }],
  ['in 3 Tagen Rückruf', { title: 'Rückruf', due: on(12, 17) }],
  ['Projekt um 10', { title: 'Projekt', due: on(12, 14, '10:00') }],
  ['Termin am Montag', { title: 'Termin', due: on(12, 14) }],
  ['Steuererklärung in 2 Wochen', { title: 'Steuererklärung', due: on(12, 28) }],
  ['Team-Meeting nächste Woche', { title: 'Team-Meeting', due: on(12, 21) }],
  ['Rechnung heute', { title: 'Rechnung', due: on(12, 14) }],
  ['Arzttermin Freitag 16:30', { title: 'Arzttermin', due: on(12, 18, '16:30') }],
  ['Präsentation morgen um 10 @julia', { title: 'Präsentation', due: on(12, 15, '10:00'), person: 'julia' }],
  ['Angebot schicken ! #vertrieb', { title: 'Angebot schicken', priority: 2, folder: 'vertrieb' }],
  ['Server neu starten in einer Stunde', { title: 'Server neu starten', due: on(12, 14, '10:00') }],
  ['Kuchen backen für Samstag', { title: 'Kuchen backen', due: on(12, 19) }],
  ['Bis Mittwoch Folien fertig', { title: 'Folien fertig', due: on(12, 16) }],
  ['Rückmeldung an Lea 17 Uhr', { title: 'Rückmeldung an Lea', due: on(12, 14, '17:00') }],
  ['Urlaub beantragen am 3. März', { title: 'Urlaub beantragen', due: on(3, 3, undefined, 2027) }],
  ['Miete überweisen !!', { title: 'Miete überweisen', priority: 1 }],
  ['Vertrag prüfen spätestens Donnerstag', { title: 'Vertrag prüfen', due: on(12, 17) }],
  ['Geburtstagsgeschenk für @mama kaufen', { title: 'Geburtstagsgeschenk für kaufen', person: 'mama' }],
  ['Morgen Blumen gießen', { title: 'Blumen gießen', due: on(12, 15) }],
  ['Sonntag Eltern anrufen', { title: 'Eltern anrufen', due: on(12, 20) }],
  ['Samstag 11 Uhr Fußball', { title: 'Fußball', due: on(12, 19, '11:00') }],
  ['Dienstag Steuerberater', { title: 'Steuerberater', due: on(12, 15) }],
  ['Mittwoch 8:30 Standup', { title: 'Standup', due: on(12, 16, '08:30') }],
  ['Donnerstag Abgabe !!', { title: 'Abgabe', due: on(12, 17), priority: 1 }],
  ['Projektplan #arbeit morgen', { title: 'Projektplan', due: on(12, 15), folder: 'arbeit' }],
  ['Paket abholen um 18:00', { title: 'Paket abholen', due: on(12, 14, '18:00') }],
  ['Flug buchen bis 20. Dezember', { title: 'Flug buchen', due: on(12, 20) }],
  ['Hausaufgaben übermorgen', { title: 'Hausaufgaben', due: on(12, 16) }],
  ['Zahnarzt nächsten Montag 9:00', { title: 'Zahnarzt', due: on(12, 21, '09:00') }],
  ['Ölwechsel in 5 Tagen', { title: 'Ölwechsel', due: on(12, 19) }],
  ['Rechnung an @Kunde schicken !', { title: 'Rechnung an schicken', priority: 2, person: 'Kunde' }],
  ['Frühstück um 7', { title: 'Frühstück', due: on(12, 15, '07:00') }],
  ['Konzert am 24. Dezember 20 Uhr', { title: 'Konzert', due: on(12, 24, '20:00') }],
  ['heute 14:00 Telefonat', { title: 'Telefonat', due: on(12, 14, '14:00') }],
  ['Steuer !!! #finanzen', { title: 'Steuer', priority: 1, folder: 'finanzen' }],
  ['Treffen mit @Max am Freitag', { title: 'Treffen mit', due: on(12, 18), person: 'Max' }],
  ['Fenster putzen am Samstag', { title: 'Fenster putzen', due: on(12, 19) }],
  ['Auto waschen 16 Uhr', { title: 'Auto waschen', due: on(12, 14, '16:00') }],
  ['Anruf bei Oma übermorgen 11:00 !', { title: 'Anruf bei Oma', due: on(12, 16, '11:00'), priority: 2 }],
  ['Wochenbericht Freitag 17 Uhr !!', { title: 'Wochenbericht', due: on(12, 18, '17:00'), priority: 1 }],
  ['Feedback von @lena einholen', { title: 'Feedback von einholen', person: 'lena' }],
  ['Reifen wechseln in einer Woche', { title: 'Reifen wechseln', due: on(12, 21) }],
  // only words
  ['Mo Abstimmung', none('Mo Abstimmung')],
  ['Do Bericht schreiben', none('Do Bericht schreiben')],
  ['So viel zu tun', none('So viel zu tun')],
  ['Einkaufen gehen', none('Einkaufen gehen')],
  ['Mittagessen mit Tom', none('Mittagessen mit Tom')],
  ['Wäsche waschen', none('Wäsche waschen')],
  ['Lesen', none('Lesen')],
  ['Notizen aufräumen', none('Notizen aufräumen')],
  ['Geschenk kaufen', none('Geschenk kaufen')],
  ['Kapitel 10-12 lesen', none('Kapitel 10-12 lesen')],
  ['1:1 mit Bob vorbereiten', none('1:1 mit Bob vorbereiten')],
  ['Termin am 24.12. 20 Uhr', { title: 'Termin', due: on(12, 24, '20:00') }],
  ['Abgabe bis 3.1.', { title: 'Abgabe', due: on(1, 3, undefined, 2027) }],
  ['Rechnung 15.01.2027 zahlen', { title: 'Rechnung zahlen', due: on(1, 15, undefined, 2027) }],
]

describe.each([['English', 'en', english], ['German', 'de', german]] as const)('%s', (_name, language, lines) => {
  it.each(lines)('%s', (line, want) => {
    const got = parseSmartInput(line, { now, language })
    expect(got).toEqual({
      title: want.title, found: !!(want.due || want.priority || want.person || want.folder),
      ...want.due, ...(want.priority ? { priority: want.priority } : {}), ...(want.person ? { person: want.person } : {}), ...(want.folder ? { folder: want.folder } : {}),
    })
  })
})

it('reads at least 100 sample lines, in both languages', () => {
  expect(english.length + german.length).toBeGreaterThanOrEqual(100)
  expect(Math.min(english.length, german.length)).toBeGreaterThanOrEqual(50)
})

it('reads German dates with an English interface and English ones with a German interface', () => {
  expect(parseSmartInput('Anna anrufen morgen 10:00', { now, language: 'en' })).toMatchObject({ title: 'Anna anrufen', ...on(12, 15, '10:00') })
  expect(parseSmartInput('Call Anna tomorrow 10:00', { now, language: 'de' })).toMatchObject({ title: 'Call Anna', ...on(12, 15, '10:00') })
})
