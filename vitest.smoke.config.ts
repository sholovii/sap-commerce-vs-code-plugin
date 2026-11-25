import { defineConfig } from 'vitest/config';

// `npm run smoke`: reports on HYBRIS_SMOKE_PROJECT (or the shop fixture). Not part of `npm test`.
export default defineConfig({
  test: {
    include: ['packages/*/smoke/**/*.smoke.ts'],
    testTimeout: 120_000,
    // Vitest hides console output of passing tests by default; the report is the point here.
    silent: false,
  },
});
