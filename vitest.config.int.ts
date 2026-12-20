import { defineConfig } from 'vitest/config';

// Integration tests run against the Postgres from docker compose: `npm run test:int`.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/int/**/*.int-spec.ts'],
    // Test files share one test database, so they run one at a time.
    fileParallelism: false,
    // The first run creates and migrates the test database.
    hookTimeout: 60_000,
  },
});
