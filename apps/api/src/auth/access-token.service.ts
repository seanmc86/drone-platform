import { createPrivateKey, createPublicKey, type KeyObject, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { calculateJwkThumbprint, exportJWK, type JWK, jwtVerify, SignJWT } from 'jose';
import { type AccessTokenClaims, AccessTokenClaimsSchema } from '@drone/shared';
import { type Env } from '../config/env.js';

/** The only algorithm we sign with or accept. Pinning it blocks `alg: none` and algorithm-confusion attacks. */
const ALG = 'EdDSA';
/** Allowed clock difference between machines when checking exp/iat. */
const CLOCK_TOLERANCE_S = 30;

export interface SignedAccessToken {
  token: string;
  expiresAt: Date;
}

/**
 * Signs and verifies access tokens with an Ed25519 key pair (ADR-003). Only this service holds the private key;
 * the public key is published at /.well-known/jwks.json so other services can verify without being able to mint.
 */
@Injectable()
export class AccessTokenService {
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;
  private readonly issuer: string;
  private readonly audience: string;
  private readonly ttlSeconds: number;
  private jwks: Promise<{ kid: string; jwk: JWK }> | undefined;

  constructor(config: ConfigService<Env, true>) {
    this.privateKey = createPrivateKey(config.get('JWT_PRIVATE_KEY', { infer: true }));
    this.publicKey = createPublicKey(this.privateKey);
    this.issuer = config.get('JWT_ISSUER', { infer: true });
    this.audience = config.get('JWT_AUDIENCE', { infer: true });
    this.ttlSeconds = config.get('ACCESS_TOKEN_TTL_SECONDS', { infer: true });
  }

  /** Public key as a JWK. `kid` is its RFC 7638 thumbprint, so it changes automatically when the key does. */
  publicJwk(): Promise<{ kid: string; jwk: JWK }> {
    this.jwks ??= (async () => {
      const jwk = await exportJWK(this.publicKey);
      const kid = await calculateJwkThumbprint(jwk);
      return { kid, jwk: { ...jwk, kid, alg: ALG, use: 'sig' } };
    })();
    return this.jwks;
  }

  async sign(claims: AccessTokenClaims, now = new Date()): Promise<SignedAccessToken> {
    const { kid } = await this.publicJwk();
    const iat = Math.floor(now.getTime() / 1000);
    const exp = iat + this.ttlSeconds;
    const token = await new SignJWT({ sid: claims.sid, role: claims.role })
      .setProtectedHeader({ alg: ALG, kid, typ: 'at+jwt' })
      .setSubject(claims.sub)
      .setIssuer(this.issuer)
      .setAudience(this.audience)
      .setIssuedAt(iat)
      .setExpirationTime(exp)
      .setJti(randomUUID())
      .sign(this.privateKey);
    return { token, expiresAt: new Date(exp * 1000) };
  }

  /** Throws on any problem: bad signature, wrong alg/issuer/audience/type, expired, or unexpected claims. */
  async verify(token: string): Promise<AccessTokenClaims> {
    const { payload } = await jwtVerify(token, this.publicKey, {
      algorithms: [ALG],
      issuer: this.issuer,
      audience: this.audience,
      typ: 'at+jwt',
      clockTolerance: CLOCK_TOLERANCE_S,
      requiredClaims: ['sub', 'exp', 'iat', 'jti'],
    });
    return AccessTokenClaimsSchema.parse(payload);
  }
}
