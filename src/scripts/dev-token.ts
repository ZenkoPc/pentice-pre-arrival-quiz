import { JwtService } from '@nestjs/jwt';
import { subjectClaimsSchema } from '../auth/auth-user.js';
import { env } from '../config/env.js';

// Mints a demo token signed with JWT_SECRET, valid for 12 hours. In
// production, tokens come from Pentice's account system, not from here.
// Usage: npm run token:dev -- guest <guestRef>   |   npm run token:dev -- staff [staffRef]

const [role, ref] = process.argv.slice(2);
// exp comes from expiresIn below.
const claims = subjectClaimsSchema.safeParse({
  role,
  sub: ref ?? (role === 'staff' ? 'staff-1' : undefined),
});
if (!claims.success) {
  console.error(
    'Usage: npm run token:dev -- guest <guestRef> | staff [staffRef]',
  );
  process.exit(1);
}
console.log(
  new JwtService({ secret: env.JWT_SECRET }).sign(claims.data, {
    algorithm: 'HS256',
    expiresIn: '12h',
  }),
);
