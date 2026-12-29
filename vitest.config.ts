import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // This dependency tree is npm ci-managed; don't invoke Windows' mapped-drive
  // realpath probe just to resolve workspace modules in sandboxed test runs.
  resolve: {
    preserveSymlinks: true,
    alias: {
      '@deepseek-ai/dsh-client-ui-primitives/client': fileURLToPath(new URL('./tests/support/primitives.mjs', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    include: ['tests/**/*.spec.{ts,tsx,jsx}'],
    css: { modules: { classNameStrategy: 'non-scoped' } },
    server: { deps: { inline: ['@deepseek-ai/dsh-client-ui-settings-models'] } },
    coverage: {
      reporter: ['text', 'html'],
    },
  },
})
