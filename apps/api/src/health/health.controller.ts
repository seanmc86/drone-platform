import { Controller, Get, HttpStatus } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { type HealthResponse, HealthResponseSchema } from '@drone/shared';
import { Public } from '../auth/decorators.js';
import { Errors, Returns } from '../common/returns.decorator.js';

@ApiTags('health')
@Controller('health')
export class HealthController {
  @Public()
  @Get()
  @Returns(HttpStatus.OK, HealthResponseSchema, 'The API process is alive')
  @Errors(HttpStatus.INTERNAL_SERVER_ERROR)
  check(): HealthResponse {
    return {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime() * 1000) / 1000,
      version: process.env.npm_package_version ?? '0.0.0',
    };
  }
}
