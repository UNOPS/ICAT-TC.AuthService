import { ClassSerializerInterceptor, INestApplication } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';
import { LoginProfile } from '../entities/loginProfile.entity';
import { LoginRole } from '../entities/role.entity';
import { EmailConfirmationService } from '../service/emailConfirmation.service';
import { LoginProfileService } from '../service/loginProfile.service';
import { RoleService } from '../service/role.service';
import { LoginProfileController } from './loginProfile.controller';

const SECRET = 'test-secret';
const TYPES = {
  1: { id: 1, code: LoginRole.Country_Admin },
  2: { id: 2, code: LoginRole.Country_User },
  11: { id: 11, code: LoginRole.MASTER_ADMIN },
};

describe('LoginProfileController over HTTP', () => {
  let app: INestApplication;
  let rows: Record<string, LoginProfile>;
  let saved: LoginProfile[];

  const row = (id: string, typeId: number, coutryId: number) =>
    Object.assign(new LoginProfile(), {
      id, userName: `${id}@example.org`, userType: TYPES[typeId], coutryId,
      password: 'HASH', salt: 'SALT', otp: 123456, otpExpireAt: new Date(),
    });
  const token = (claims: object) => 'Bearer ' + new JwtService({ secret: SECRET }).sign(claims);
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.JWT_VERIFICATION_TOKEN_SECRET = SECRET;
    // Read by the strategy's constructor and by passport, so loaded after the secret is set.
    const { JwtStrategy } = await import('src/auth/strategies/jwt.strategy');
    const { JwtAuthGuard } = await import('src/auth/guards/jwt-auth.guard');
    const service = {
      getById: async (id: string) => rows[id] ?? null,
      isEmailTaken: async (name: string) => Object.values(rows).some((r) => r.userName === name),
      isUserAvailable: async (name: string) => service.isEmailTaken(name),
      addLoginProfile: async (lp: LoginProfile) => { saved.push(lp); return lp; },
      update: async () => undefined,
    };
    const module = await Test.createTestingModule({
      imports: [PassportModule],
      controllers: [LoginProfileController],
      providers: [
        JwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_INTERCEPTOR, useClass: ClassSerializerInterceptor },
        { provide: LoginProfileService, useValue: service },
        { provide: RoleService, useValue: { findOne: async ({ where }) => TYPES[where.id] ?? null } },
        { provide: EmailConfirmationService, useValue: { sendVerificationLink: jest.fn() } },
        { provide: getRepositoryToken(LoginProfile), useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    saved = [];
    rows = { admin: row('admin', 1, 5), user: row('user', 2, 5), other: row('other', 2, 6) };
  });

  afterAll(() => app.close());

  it.each([
    ['get', '/login-profile'],
    ['get', '/login-profile/user'],
    ['get', '/login-profile/by-id?id=user'],
    ['patch', '/login-profile/user'],
    ['patch', '/login-profile/update'],
    ['put', '/login-profile/user'],
    ['delete', '/login-profile/user'],
    ['delete', '/login-profile/remove?id=user'],
    ['post', '/login-profile'],
    ['post', '/login-profile/bulk'],
  ])('%s %s no longer exists, even for an admin', async (method, path) => {
    await http()[method](path).set('Authorization', token({ sub: 'admin' })).send({}).expect(404);
  });

  it('answers isUserAvailable with a boolean only', async () => {
    const known = await http().get('/login-profile/isUserAvailable/user@example.org').expect(200);
    expect(known.text).toBe('true');
    const unknown = await http().get('/login-profile/isUserAvailable/nobody@example.org').expect(200);
    expect(unknown.text).toBe('false');
  });

  it('toggles a login for a manager of the same country, without credentials in the response', async () => {
    const res = await http().get('/login-profile/updateStatus?role=user').set('Authorization', token({ sub: 'admin' })).expect(200);
    expect(res.body.status).toBe(-10);
    for (const field of ['password', 'salt', 'otp', 'otpExpireAt']) {
      expect(res.body).not.toHaveProperty(field);
    }
  });

  it('refuses updateStatus for anyone else', async () => {
    const toggle = (id: string, claims?: object) => {
      const req = http().get('/login-profile/updateStatus?role=' + id);
      return claims ? req.set('Authorization', token(claims)) : req;
    };
    await toggle('user').expect(401);
    await toggle('user', { email: 'invited@example.org' }).expect(401);
    await toggle('admin', { sub: 'user' }).expect(403);
    await toggle('other', { sub: 'admin' }).expect(403);
    await toggle('missing', { sub: 'admin' }).expect(404);
  });

  it('registers anonymous callers as External whatever they send', async () => {
    await http().post('/login-profile/createuser')
      .send({ id: 'admin', userName: 'new@example.org', password: 'x', isEmailConfirmed: true, coutryId: 5 })
      .expect(201);
    expect(saved[0].id).toBeUndefined();
    expect(saved[0]).toMatchObject({ userType: { id: 12 }, coutryId: 0 });
  });

  it('checks who asks for any other user type', async () => {
    const create = (typeId: number, claims?: object) => {
      const req = http().post('/login-profile/createuser');
      if (claims) req.set('Authorization', token(claims));
      return req.send({ userName: 'new@example.org', userType: { id: typeId }, coutryId: 5, insId: 3 });
    };
    await create(11).expect(401);
    await create(11, { sub: 'admin' }).expect(403);
    await create(2, { sub: 'user' }).expect(403);
    await create(2, { sub: 'admin' }).expect(201);
    expect(saved).toHaveLength(1);
  });
});
