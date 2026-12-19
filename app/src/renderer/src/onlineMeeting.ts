const providers: [RegExp, string][] = [
  [/\b(?:google meet|meet\.google\.com)\b/i, 'Google Meet'],
  [/\bzoom\b/i, 'Zoom'],
  [/\b(?:microsoft teams|teams\.(?:microsoft|live)\.com)\b/i, 'Microsoft Teams'],
  [/\b(?:jitsi|meet\.jit\.si)\b/i, 'Jitsi'],
  [/\b(?:slack huddle|app\.slack\.com\/huddle)\b/i, 'Slack Huddle'],
  ...['Webex', 'FaceTime', 'Discord', 'Whereby', 'GoToMeeting', 'BlueJeans', 'Chime', 'Skype', 'RingCentral']
    .map((name): [RegExp, string] => [new RegExp(`\\b${name}\\b`, 'i'), name]),
]

function provider(value: string) {
  return providers.find(([pattern]) => pattern.test(value))?.[1]
}

export function isOnlineMeetingLocation(location?: string | null): boolean {
  return !!location && (!!provider(location) || /https?:\/\/|\b(?:online|virtual|remote|video call|conference call)\b/i.test(location))
}

export function meetingPlace(location?: string | null, joinUrl?: string | null) {
  const venue = location?.trim()
  const join = [joinUrl?.trim(), venue].find(value => value && /^https?:\/\/[^\s]+$/i.test(value))
  const online = isOnlineMeetingLocation(venue) || (!venue && !!join)
  return { venue, online, join, label: provider(venue || '') || provider(join || '') }
}
