import {configDefaults, defineConfig} from 'vitest/config'

// Native credential acceptance tests, run only by scripts/native-acceptance.mjs on
// ephemeral CI runners. They use the real OS credential store, so files run one at a time.
export default defineConfig({
  test: {
    disableConsoleIntercept: true,
    exclude: [...configDefaults.exclude, '**/dist/**'],
    fileParallelism: false,
    hookTimeout: 30_000,
    include: ['test/acceptance/**/*.test.ts'],
    testTimeout: 30_000,
  },
})
