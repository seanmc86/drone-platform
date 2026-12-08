/**
 * Writes apps/api/openapi.json from the built app. CI regenerates it and fails if the committed file differs,
 * so every API change shows up as a reviewable diff. Run via `pnpm openapi:generate` (builds first: NestJS DI
 * needs the decorator metadata that tsc emits).
 */
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';

// The document doesn't depend on secrets or a database: use throwaway values and never connect.
process.env.DATABASE_URL ??= 'postgres://openapi:openapi@localhost:5432/openapi';
process.env.JWT_PRIVATE_KEY ??= generateKeyPairSync('ed25519').privateKey.export({
  type: 'pkcs8',
  format: 'pem',
});
process.env.TELEMETRY_PARTITION_MAINTENANCE = 'false';

const { AppModule } = await import('./app.module.js');
const { buildOpenApiDocument } = await import('./openapi.js');

// eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest types its options as classes; a literal is the documented usage
const app = await NestFactory.create(AppModule, { logger: ['error'] });
const document = buildOpenApiDocument(app);
const out = fileURLToPath(new URL('../openapi.json', import.meta.url));
writeFileSync(out, `${JSON.stringify(document, null, 2)}\n`);
await app.close();
console.log(`Wrote ${out}`);
