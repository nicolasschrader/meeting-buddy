import { rmSync } from 'node:fs'

/** the run's temporary root (playwright.config.ts), with every folder the specs made under it */
export default function teardown() {
  const root = process.env.YOGURT_E2E_TMP
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
}
