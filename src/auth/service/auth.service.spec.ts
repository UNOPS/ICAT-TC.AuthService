import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { of } from 'rxjs';
import { ProfileStatus } from 'src/login-profile/entities/loginProfile.entity';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const jwt = new JwtService({ secret: 'access' });
  let profile: any;
  let profiles: any;
  let email: { send: jest.Mock };
  let service: AuthService;

  beforeEach(() => {
    process.env.JWT_REFRESH_KEY = 'refresh';
    profile = {
      id: 'p1', userName: 'a@b.org', status: 0, coutryId: 5, insId: 3,
      userType: { id: 1, code: 'Country Admin' }, isEmailConfirmed: true,
      profileState: ProfileStatus.Active, otp: 0, otpExpireAt: null,
    };
    profiles = {
      getById: jest.fn(async () => profile),
      getByUserName: jest.fn(async () => profile),
      update: jest.fn(),
      updateLoginProfile: jest.fn(),
    };
    email = { send: jest.fn() };
    const http = { get: () => of({ data: { countrysector: [{ id: 7 }] } }) };
    service = new AuthService(profiles, jwt, email as any, http as any, {} as any);
  });

  const refreshToken = (sub: string) => jwt.sign({ sub }, { secret: 'refresh', expiresIn: 60 });
  const refresh = (token: string) => service.refresh({ token }, { id: 'p1' } as any);

  it('keeps the login claims when a token is refreshed', async () => {
    const { token } = await refresh(refreshToken('p1'));
    expect(jwt.verify(token)).toMatchObject({
      sub: 'p1', username: 'a@b.org', role: { code: 'Country Admin' }, countryId: 5, insId: 3, sectorId: [7],
    });
  });

  it('refuses a refresh for an inactive login, another login or a bad token', async () => {
    await expect(refresh(refreshToken('p2'))).rejects.toThrow(UnauthorizedException);
    await expect(refresh('nonsense')).rejects.toThrow(UnauthorizedException);
    profile.status = -10;
    await expect(refresh(refreshToken('p1'))).rejects.toThrow(UnauthorizedException);
  });

  it('sends a 6-digit OTP and escapes the caller-supplied name', async () => {
    await service.forgotPasswordRequest('a@b.org', '<a href="x">Eve</a>');
    expect(String(profile.otp)).toMatch(/^\d{6}$/);
    expect(email.send.mock.calls[0][2]).not.toContain('<a href');
  });

  it('accepts a new password only within the window after a correct OTP', async () => {
    await service.forgotPasswordRequest('a@b.org', 'Ann');
    expect(await service.reset('a@b.org', 'new')).toBe(false);
    expect((await service.checkOTP('a@b.org', profile.otp)).status).toBe(true);
    profile.otpExpireAt = new Date(Date.now() - 1000);
    expect(await service.reset('a@b.org', 'new')).toBe(false);
    profile.otpExpireAt = new Date(Date.now() + 1000);
    expect(await service.reset('a@b.org', 'new')).toBe(true);
  });
});
