import { z } from 'zod';

export const ROLES = ['guest', 'staff'] as const;
export type Role = (typeof ROLES)[number];

/** Who the token is for: `sub` is the guest's account id. */
export const subjectClaimsSchema = z.object({
  sub: z.string().trim().min(1).max(200),
  role: z.enum(ROLES),
});

/**
 * Claims every token must carry. `exp` is required: passport-jwt only checks
 * an expiry that is present, so a token without one would never expire.
 */
export const tokenClaimsSchema = subjectClaimsSchema.extend({
  exp: z.number().int().positive(),
});

/** The caller, from a verified token. guestRef always comes from `sub`. */
export interface AuthUser {
  guestRef: string;
  role: Role;
}
