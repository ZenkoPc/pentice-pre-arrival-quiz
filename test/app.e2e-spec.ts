import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

// The whole app with its global guards. Only reads: no route here writes.
describe('auth (e2e)', () => {
  let app: INestApplication<App>;
  const sign = (claims: object, secret = process.env.JWT_SECRET ?? '') =>
    new JwtService({ secret }).sign(claims, {
      algorithm: 'HS256',
      expiresIn: '5m',
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('401 without a valid token, 403 for the wrong role, through for the right one', async () => {
    const server = app.getHttpServer();
    const guest = sign({ sub: 'guest-e2e', role: 'guest' });
    const staff = sign({ sub: 'staff-e2e', role: 'staff' });
    const forged = sign({ sub: 'staff-e2e', role: 'staff' }, 'x'.repeat(48));

    await request(server).get('/v1/buildings/999999').expect(401);
    await request(server)
      .get('/v1/buildings/999999')
      .auth(forged, { type: 'bearer' })
      .expect(401);
    await request(server)
      .get('/v1/buildings/999999')
      .auth(sign({ sub: 'x', role: 'admin' }), { type: 'bearer' })
      .expect(401);
    const noExpiry = new JwtService({ secret: process.env.JWT_SECRET }).sign(
      { sub: 'staff-e2e', role: 'staff' },
      { algorithm: 'HS256' },
    );
    await request(server)
      .get('/v1/buildings/999999')
      .auth(noExpiry, { type: 'bearer' })
      .expect(401);
    await request(server)
      .get('/v1/buildings/999999')
      .auth(guest, { type: 'bearer' })
      .expect(403);
    await request(server)
      .get('/v1/attempts/some-token')
      .auth(staff, { type: 'bearer' })
      .expect(403);
    await request(server)
      .get('/v1/buildings/999999')
      .auth(staff, { type: 'bearer' })
      .expect(404);
    await request(server)
      .get('/v1/attempts/no-such-token')
      .auth(guest, { type: 'bearer' })
      .expect(404);
  });
});
