import { generateKeyPairSync } from 'node:crypto';
import { type Server } from 'node:http';
import { type Type } from '@nestjs/common';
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
 * Boots the real AppModule with the same configureApp() as production, against a fresh migrated database.
 * Env is set before AppModule is imported because config is validated at import time; Vitest isolates modules
 * per test file, so each file gets its own app and database.
 */
export async function bootTestApp(
  env: Record<string, string> = {},
  extraControllers: Type[] = [],
): Promise<TestApp> {
  const databaseUrl = await createTestDatabase();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    JWT_PRIVATE_KEY: generateKeyPairSync('ed25519').privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }),
    ...env,
  });

  const { AppModule } = await import('../../src/app.module.js');
  const { configureApp } = await import('../../src/configure-app.js');

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: extraControllers,
  }).compile();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest types its options as classes; a literal is the documented usage
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  configureApp(app);
  await app.init();

  return {
    app,
    server: app.getHttpServer(),
    databaseUrl,
    close: () => app.close(),
  };
}
