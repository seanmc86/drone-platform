import { BadRequestException, Body, Controller, Get, HttpStatus, Post } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../../src/auth/decorators.js';
import { Returns } from '../../src/common/returns.decorator.js';

/**
 * Test-only routes that exercise the request pipe, the response serializer and the error filter, which the real
 * routes of a given week may not cover. Mounted by bootTestApp(env, [ProbeController]); never part of AppModule.
 */
const ProbeRequestSchema = z.object({
  count: z.coerce.number().int(),
  name: z.string().trim().min(1),
  nested: z.object({ items: z.array(z.object({ id: z.int() })) }),
});
const ProbeResponseSchema = z.object({ count: z.number(), name: z.string() });

@Public() // the global AuthGuard would otherwise answer 401 before these routes run
@Controller('__probe')
export class ProbeController {
  @Post('validate')
  @Returns(HttpStatus.OK, ProbeResponseSchema)
  validate(
    @Body({ schema: ProbeRequestSchema }) body: z.infer<typeof ProbeRequestSchema>,
  ): z.infer<typeof ProbeResponseSchema> {
    return { count: body.count, name: body.name };
  }

  /** Returns a field the response schema doesn't declare; the serializer must strip it. */
  @Get('leak')
  @Returns(HttpStatus.OK, ProbeResponseSchema)
  leak() {
    return { count: 1, name: 'visible', passwordHash: 'must-not-leak' };
  }

  @Get('http-string')
  httpString(): never {
    throw new BadRequestException('plain message');
  }

  @Get('http-array')
  httpArray(): never {
    throw new BadRequestException(['first problem', 'second problem']);
  }

  @Get('boom')
  boom(): never {
    throw new Error('connection string postgres://user:hunter2@db/prod failed');
  }
}
