import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { type JWK } from 'jose';
import { AccessTokenService } from './access-token.service.js';
import { Public } from './decorators.js';

/** Public signing keys (RFC 7517), so any service can verify access tokens without the private key. */
@ApiTags('auth')
@Controller('.well-known')
export class JwksController {
  constructor(private readonly tokens: AccessTokenService) {}

  @Public()
  @Get('jwks.json')
  @Header('Cache-Control', 'public, max-age=300')
  @ApiOkResponse({ description: 'JSON Web Key Set' })
  async jwks(): Promise<{ keys: JWK[] }> {
    const { jwk } = await this.tokens.publicJwk();
    return { keys: [jwk] };
  }
}
