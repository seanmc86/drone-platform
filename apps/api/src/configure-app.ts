import { type NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { type Env } from './config/env.js';
import { buildOpenApiDocument } from './openapi.js';

/**
 * Everything applied to the HTTP app outside the module graph. Shared by main.ts and the e2e tests, so tests
 * exercise the same security headers, limits and proxy settings as production.
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  app.enableShutdownHooks();
  app.use(helmet());
  app.useBodyParser('json', { limit: '100kb' });

  // Behind the ALB, the client IP is in X-Forwarded-For; trust exactly one proxy hop, never arbitrary headers.
  if (config.get('TRUST_PROXY', { infer: true })) app.set('trust proxy', 1);

  const origins = config.get('CORS_ORIGINS', { infer: true });
  app.enableCors({ origin: origins.length ? origins : false, credentials: true });

  // Interactive docs at /docs and the raw document at /docs-json, outside production only.
  if (config.get('NODE_ENV', { infer: true }) !== 'production') {
    SwaggerModule.setup('docs', app, () => buildOpenApiDocument(app));
  }
}
