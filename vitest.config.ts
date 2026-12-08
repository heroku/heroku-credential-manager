import {configDefaults, coverageConfigDefaults, defineConfig} from 'vitest/config'

// Matches the shared defaults of defineHerokuVitestConfig from
// @heroku-cli/test-utils/vitest-config (test-utils 2.1+). Switch to the factory
// when this repo moves to test-utils 2. Run through scripts/run-unit.mjs, which
// points HOME at a throwaway directory so tests never touch the real credential store.
export default defineConfig({
  test: {
    coverage: {
      exclude: [...coverageConfigDefaults.exclude, '**/*.d.ts', '**/*.test.ts', '**/*.spec.ts', 'src/types/**'],
      include: ['src/**/*.ts'],
      provider: 'v8',
      reporter: ['text-summary', 'lcovonly'],
    },
    disableConsoleIntercept: true,
    exclude: [...configDefaults.exclude, '**/dist/**', 'test/acceptance/**'],
    hookTimeout: 15_000,
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/setup.ts'],
    testTimeout: 15_000,
  },
})
