import { defineConfig } from 'vitest/config';

/** Shared config for test suites that need Postgres (integration and e2e). */
export function databaseTestConfig(include: string[]) {
  return defineConfig({
    test: {
      globals: true,
      include,
      globalSetup: ['./test/support/global-setup.ts'],
      // Container start-up and Argon2 hashing are slower than unit tests.
      testTimeout: 30_000,
      hookTimeout: 120_000,
    },
  });
}
