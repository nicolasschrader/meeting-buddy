import { expect } from 'vitest'
/** What a finding says should be, and isn't today. One in each finding: red anywhere else, the case is broken and shows nothing */
export const claim = <T>(what: T) => expect(what, 'CLAIM')
