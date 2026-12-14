import { expect, it } from 'vitest'
import { mentionQuery } from '../src/renderer/src/components/MentionMenu'

it('"@" opens the menu only once a word starts right after it', () => {
  expect(mentionQuery('Lunch @')).toBeNull()
  expect(mentionQuery('Lunch @ 12')).toBeNull()
  expect(mentionQuery('mail ann@example')).toBeNull()
  expect(mentionQuery('Prep @Bud')).toBe('Bud')
  expect(mentionQuery('@Ann L')).toBe('Ann L')
  expect(mentionQuery('(@des')).toBe('des')
  expect(mentionQuery('@one two three four')).toBeNull()
})
