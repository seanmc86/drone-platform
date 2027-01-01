import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { type Env } from '../config/env.js';
import { AccessTokenService } from './access-token.service.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { JwksController } from './jwks.controller.js';

@Module({
  imports: [
    // In-memory store: per instance. Moves to Redis if week 5 introduces it (ADR-003).
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        throttlers: [
          { ttl: 60_000, limit: config.get('AUTH_RATE_LIMIT_PER_MINUTE', { infer: true }) },
        ],
        errorMessage: 'Too many attempts. Try again later.',
        // Only /auth/* is limited, with one budget per IP shared by all its endpoints (the default key
        // includes the handler, which would give every endpoint its own quota).
        skipIf: (context) => context.getClass() !== AuthController,
        generateKey: (_context, tracker, throttlerName) => `auth:${throttlerName}:${tracker}`,
      }),
    }),
  ],
  controllers: [AuthController, JwksController],
  providers: [
    AccessTokenService,
    AuthService,
    // Global guards run in this order. The limiter comes first so requests with invalid tokens are counted too:
    // otherwise /auth/me and /auth/logout-all would let an attacker trigger JWT verification without limit.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Every route in the app requires a valid access token unless marked @Public().
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AccessTokenService],
})
export class AuthModule {}
