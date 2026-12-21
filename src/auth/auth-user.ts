import { z } from 'zod';

export const ROLES = ['guest', 'staff'] as const;
export type Role = (typeof ROLES)[number];

/** Claims every token must carry: `sub` is the guest's account id. */
export const tokenClaimsSchema = z.object({
  sub: z.string().trim().min(1).max(200),
  role: z.enum(ROLES),
});

/** The caller, from a verified token. guestRef always comes from `sub`. */
export interface AuthUser {
  guestRef: string;
  role: Role;
}
