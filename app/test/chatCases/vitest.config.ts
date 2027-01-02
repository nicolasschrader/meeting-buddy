import { defineConfig } from 'vitest/config'
// The 57 cases of PLAN.md section 7.1, apart from the normal run: 24 of them are findings and red today. What each is for: docs/chat/prueffaelle.md
// pnpm -C app exec vitest run --config test/chatCases/vitest.config.ts
export default defineConfig({ test: { include: ['test/chatCases/*.cases.ts'], setupFiles: ['test/setup/locale.ts'], globalSetup: ['test/setup/tmpRoot.ts'], testTimeout: 30_000, hookTimeout: 30_000 } })
