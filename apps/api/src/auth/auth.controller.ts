import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  AuthResponseSchema,
  LoginRequestSchema,
  type LoginRequest,
  RefreshTokenRequestSchema,
  type RefreshTokenRequest,
  RegisterRequestSchema,
  type RegisterRequest,
  type AuthResponse,
  type User,
  UserSchema,
} from '@drone/shared';
import { Client, type ClientInfo } from '../common/client-info.js';
import { Errors, Returns } from '../common/returns.decorator.js';
import { AuthService } from './auth.service.js';
import { CurrentUser, type Principal, Public } from './decorators.js';

@ApiTags('auth')
@Controller('auth')
@UseGuards(ThrottlerGuard) // per-IP rate limit on every /auth route (AUTH_RATE_LIMIT_PER_MINUTE)
@Errors(HttpStatus.TOO_MANY_REQUESTS)
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  @Returns(HttpStatus.CREATED, AuthResponseSchema, 'Account created and signed in')
  @Errors(HttpStatus.BAD_REQUEST, HttpStatus.CONFLICT)
  register(
    @Body({ schema: RegisterRequestSchema }) body: RegisterRequest,
    @Client() client: ClientInfo,
  ): Promise<AuthResponse> {
    return this.auth.register(body, client);
  }

  @Public()
  @Post('login')
  @Returns(HttpStatus.OK, AuthResponseSchema, 'Signed in')
  @Errors(HttpStatus.BAD_REQUEST, HttpStatus.UNAUTHORIZED)
  login(
    @Body({ schema: LoginRequestSchema }) body: LoginRequest,
    @Client() client: ClientInfo,
  ): Promise<AuthResponse> {
    return this.auth.login(body, client);
  }

  @Public()
  @Post('refresh')
  @Returns(HttpStatus.OK, AuthResponseSchema, 'Tokens rotated')
  @Errors(HttpStatus.BAD_REQUEST, HttpStatus.UNAUTHORIZED)
  refresh(
    @Body({ schema: RefreshTokenRequestSchema }) body: RefreshTokenRequest,
    @Client() client: ClientInfo,
  ): Promise<AuthResponse> {
    return this.auth.refresh(body.refreshToken, client);
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Session ended (also returned for unknown tokens)' })
  logout(
    @Body({ schema: RefreshTokenRequestSchema }) body: RefreshTokenRequest,
    @Client() client: ClientInfo,
  ): Promise<void> {
    return this.auth.logout(body.refreshToken, client);
  }

  @ApiBearerAuth()
  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Every session for this user ended' })
  @Errors(HttpStatus.UNAUTHORIZED)
  logoutAll(@CurrentUser() principal: Principal, @Client() client: ClientInfo): Promise<void> {
    return this.auth.logoutAll(principal, client);
  }

  @ApiBearerAuth()
  @Get('me')
  @Returns(HttpStatus.OK, UserSchema, 'The signed-in user')
  @Errors(HttpStatus.UNAUTHORIZED)
  me(@CurrentUser() principal: Principal): Promise<User> {
    return this.auth.me(principal);
  }
}
