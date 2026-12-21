import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { env } from '../config/env.js';
import { tokenClaimsSchema, type AuthUser } from './auth-user.js';

/**
 * Verifies `Authorization: Bearer <jwt>`: HS256 only (no algorithm switching),
 * signature and expiry checked by passport-jwt, claims checked with zod.
 * Production would use RS256 with the account system's JWKS.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: env.JWT_SECRET,
      algorithms: ['HS256'],
      ignoreExpiration: false,
    });
  }

  validate(payload: unknown): AuthUser {
    const claims = tokenClaimsSchema.safeParse(payload);
    if (!claims.success)
      throw new UnauthorizedException('invalid token claims');
    return { guestRef: claims.data.sub, role: claims.data.role };
  }
}
