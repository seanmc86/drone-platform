import {
  Module,
  StandardSchemaSerializerInterceptor,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { AuthModule } from './auth/auth.module.js';
import { validationError } from './common/errors.js';
import { HttpErrorFilter } from './common/http-error.filter.js';
import { validateEnv } from './config/env.js';
import { DatabaseModule } from './db/database.module.js';
import { DronesModule } from './drones/drones.module.js';
import { HealthController } from './health/health.controller.js';
import { TelemetryModule } from './telemetry/telemetry.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    DatabaseModule,
    AuthModule,
    DronesModule,
    TelemetryModule,
  ],
  controllers: [HealthController],
  providers: [
    // Requests: validate every @Body({ schema }) / @Query({ schema }) with its Zod schema (ADR-002).
    {
      provide: APP_PIPE,
      useValue: new StandardSchemaValidationPipe({
        exceptionFactory: (issues) =>
          validationError(
            issues.map((issue) => ({
              path: (issue.path ?? [])
                .map((p) => String(typeof p === 'object' ? p.key : p))
                .join('.'),
              message: issue.message,
            })),
          ),
      }),
    },
    // Responses: validate and strip each response with the schema from @Returns().
    { provide: APP_INTERCEPTOR, useClass: StandardSchemaSerializerInterceptor },
    // Errors: one ErrorResponse shape for everything.
    { provide: APP_FILTER, useClass: HttpErrorFilter },
  ],
})
export class AppModule {}
