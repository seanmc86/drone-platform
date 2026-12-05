import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    // AppModule validates env at import time, so it must be set before the test file loads
    env: { DATABASE_URL: 'postgres://drone:drone@localhost:5432/drone' },
    include: ['test/**/*.e2e-spec.ts'],
  },
});
