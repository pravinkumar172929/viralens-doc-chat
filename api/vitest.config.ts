import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: './test/setup.ts',
    fileParallelism: false, // the integration tests share one database
    testTimeout: 30_000,
    env: {
      AI_PROVIDER: 'demo',
      DATABASE_ADMIN_URL: process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5433/docchat_test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://docchat_app:docchat_app@localhost:5433/docchat_test',
    },
  },
});
