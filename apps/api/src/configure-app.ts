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
  const isProduction = config.get('NODE_ENV', { infer: true }) === 'production';
  // helmet's default CSP adds upgrade-insecure-requests, which makes Safari rewrite http://localhost to https
  // and breaks /docs in development. Keep it in production, where everything is served over TLS.
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: { 'upgrade-insecure-requests': isProduction ? [] : null },
      },
    }),
  );

  // CORS must be registered before the body parser: useBodyParser adds its middleware immediately, so a
  // parser registered first would run (and could reject an oversized body) before CORS headers are set.
  const origins = config.get('CORS_ORIGINS', { infer: true });
  app.enableCors({ origin: origins.length ? origins : false, credentials: true });
  app.useBodyParser('json', { limit: '100kb' });

  // Behind the ALB, the client IP is in X-Forwarded-For; trust exactly one proxy hop, never arbitrary headers.
  if (config.get('TRUST_PROXY', { infer: true })) app.set('trust proxy', 1);

  // Interactive docs at /docs and the raw document at /docs-json, outside production only.
  if (!isProduction) {
    SwaggerModule.setup('docs', app, () => buildOpenApiDocument(app));
  }
}
