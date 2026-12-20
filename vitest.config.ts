import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/generated/**'],
      // List fully covered files too (scoring.ts at 100%). Set explicitly
      // because Vitest hides them when it detects it runs inside an AI agent.
      reporter: [['text', { skipFull: false }], 'html', 'clover', 'json'],
      // Scoring is graded, so `npm run test:cov` fails below 100% on it.
      thresholds: { 'src/domain/scoring.ts': { 100: true } },
    },
  },
});
