import { expect, it } from 'vitest'
import { BEFORE, codeOf, teamServer, UPDATED_ONCE } from './teamSyncMacs'

// Part 1-03j-1 in PLAN.md: what the other team sync tests need is there, each with a test that says what is missing
it.each([['before part 1-03j', BEFORE, 0], ['with the first update of 1-03j', UPDATED_ONCE, 1]])('the version %s is in the history and runs', async (_, commit, updated) => {
  const store = (await codeOf(commit)).openStore(':memory:')
  // the mark of that first update tells the two apart
  expect(store.db.prepare("SELECT count(*) AS n FROM pragma_table_info('sync_state') WHERE name = 'agreed_on_update'").get()).toEqual({ n: updated })
  store.close()
}, 60_000)

it.each(['memory', 'postgres'])('the team server runs from its own code [%s]', async (kind) => {
  const h = await teamServer<{ close(): Promise<void>; user(name: string): Promise<{ id: string }> }>(kind)
  expect((await h.user('Vera')).id).toBeTruthy()
  await h.close()
}, 60_000)
