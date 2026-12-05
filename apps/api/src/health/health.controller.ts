import { Controller, Get } from '@nestjs/common';
import { type HealthResponse } from '@drone/shared';

@Controller('health')
export class HealthController {
  @Get()
  check(): HealthResponse {
    return {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime() * 1000) / 1000,
      version: process.env.npm_package_version ?? '0.0.0',
    };
  }
}
