import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // A test-only secret: env.ts requires JWT_SECRET, and dotenv never
    // overrides a variable that is already set.
    env: { JWT_SECRET: 'test-only-secret-not-used-anywhere-else-0123456789' },
  },
});
