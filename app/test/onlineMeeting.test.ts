import { expect, it } from 'vitest'
import { isOnlineMeetingLocation, meetingPlace } from '../src/renderer/src/onlineMeeting'

it.each(['Google Meet (instructions in description)', 'meet.google.com/abc', 'ZOOM', 'zoom.us', 'Microsoft Teams', 'teams.microsoft.com', 'teams.live.com', 'Webex', 'FaceTime', 'Discord', 'Whereby', 'Jitsi', 'Slack Huddle', 'GoToMeeting', 'BlueJeans', 'Chime', 'Skype', 'RingCentral', 'online', 'virtual', 'remote', 'video call', 'conference call', 'https://example.org/call', 'http://example.org'])('recognizes %s', value => {
  expect(isOnlineMeetingLocation(value)).toBe(true)
})
it.each([null, undefined, '', 'Conference room 2', '123 Main St, Berlin', 'Zoomer Hall', 'Teams room'])('keeps %s offline', value => {
  expect(isOnlineMeetingLocation(value)).toBe(false)
})
it('uses a web location as fallback and preserves hybrid venues', () => {
  expect(meetingPlace('https://zoom.us/j/123')).toMatchObject({ label: 'Zoom', join: 'https://zoom.us/j/123' })
  expect(meetingPlace('Room 2', 'https://zoom.us/j/123').online).toBe(false)
  expect(meetingPlace('Google Meet', 'javascript:example').join).toBeUndefined()
})
