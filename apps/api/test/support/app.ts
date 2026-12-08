import { type Server } from 'node:http';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createTestDatabase } from './database.js';

export interface TestApp {
  app: NestExpressApplication;
  server: Server;
  databaseUrl: string;
  close: () => Promise<void>;
}

/**
 * Boots the real AppModule against a fresh migrated database.
 * Env is set before AppModule is imported because config is validated at import time; Vitest isolates modules
 * per test file, so each file gets its own app and database.
 */
export async function bootTestApp(env: Record<string, string> = {}): Promise<TestApp> {
  const databaseUrl = await createTestDatabase();
  Object.assign(process.env, { NODE_ENV: 'test', DATABASE_URL: databaseUrl, ...env });

  const { AppModule } = await import('../../src/app.module.js');

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  await app.init();

  return {
    app,
    server: app.getHttpServer(),
    databaseUrl,
    close: () => app.close(),
  };
}
