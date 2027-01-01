import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'
import counts from '../teamSyncCounts.json'

// A gate reads "passed", and a skipped or lost test passes too. So the run itself is red when a file in
// teamSyncCounts.json is gone, or ran without exactly that many tests passing. Change the number with the tests.
// As a global setup it also counts when --reporter replaces the reporters.
export default ({ vitest, config }: TestProject) => () => {
  if (vitest.config.testNamePattern) return console.warn('Number of team sync tests not checked: -t runs only some of them')
  // not in vitest's types. Gone one day, a run of single files is red here, and no whole run passes unseen
  const { filenamePattern } = vitest as unknown as { filenamePattern?: string[] }
  const ran = vitest.state.getTestModules(), whole = !filenamePattern && !vitest.config.shard, wrong: string[] = []
  for (const [file, expected] of Object.entries(counts)) {
    const path = join(config.root, file), module = ran.find((m) => join(m.moduleId) === path)
    if (!module) { if (whole || !existsSync(path)) wrong.push(`${file}: did not run, ${expected} tests expected`); continue }
    const states = [...module.children.allTests()].map((t) => t.result().state), passed = states.filter((s) => s === 'passed').length
    if (passed !== expected || states.length !== expected) wrong.push(`${file}: ${passed} of ${states.length} passed, ${expected} expected`)
  }
  if (wrong.length) throw new Error(`Team sync tests missing or skipped (app/test/teamSyncCounts.json)\n${wrong.join('\n')}`)
}
