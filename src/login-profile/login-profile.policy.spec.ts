import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { RecordStatus } from 'src/shared/entities/base.tracking.entity';
import { LoginProfile } from './entities/loginProfile.entity';
import { LoginRole, UserType } from './entities/role.entity';
import {
  EXTERNAL_USER_TYPE_ID,
  assertCanManage,
  buildNewLogin,
  isActiveUserManager,
} from './login-profile.policy';

const type = (id: number, code: string) => ({ id, code } as UserType);
const COUNTRY_USER = type(2, LoginRole.Country_User);
const COUNTRY_ADMIN = type(1, LoginRole.Country_Admin);
const MASTER = type(11, LoginRole.MASTER_ADMIN);

function login(userType: UserType, coutryId: number | null, status = RecordStatus.Active): LoginProfile {
  return Object.assign(new LoginProfile(), { userType, coutryId, status });
}

describe('isActiveUserManager', () => {
  it('accepts active admins and rejects everyone else', () => {
    expect(isActiveUserManager(login(COUNTRY_ADMIN, 5))).toBe(true);
    expect(isActiveUserManager(login(COUNTRY_ADMIN, 5, RecordStatus.InActive))).toBe(false);
    expect(isActiveUserManager(login(COUNTRY_USER, 5))).toBe(false);
    expect(isActiveUserManager(login(undefined, 5))).toBe(false);
    expect(isActiveUserManager(null)).toBe(false);
  });
});

describe('assertCanManage', () => {
  it('lets a Master Admin manage anyone', () => {
    expect(() => assertCanManage(login(MASTER, null), login(COUNTRY_ADMIN, 5))).not.toThrow();
    expect(() => assertCanManage(login(MASTER, null), login(MASTER, null))).not.toThrow();
  });

  it('keeps other managers inside their own country', () => {
    expect(() => assertCanManage(login(COUNTRY_ADMIN, 5), login(COUNTRY_USER, 5))).not.toThrow();
    expect(() => assertCanManage(login(COUNTRY_ADMIN, 5), login(COUNTRY_USER, 6))).toThrow(ForbiddenException);
    expect(() => assertCanManage(login(COUNTRY_ADMIN, 5), login(MASTER, 5))).toThrow(ForbiddenException);
    expect(() => assertCanManage(login(COUNTRY_ADMIN, null), login(COUNTRY_USER, null))).toThrow(ForbiddenException);
  });
});

describe('buildNewLogin', () => {
  it('makes a self-registration External and ignores every other field', () => {
    const body = {
      userName: ' new@example.org ',
      userType: {},
      id: 'existing-id',
      password: 'hash',
      salt: 'salt',
      isEmailConfirmed: true,
      coutryId: 5,
      insId: 9,
    };
    const created = buildNewLogin(body, null, null);
    expect(created).toMatchObject({
      userName: 'new@example.org',
      userType: { id: EXTERNAL_USER_TYPE_ID },
      coutryId: 0,
      insId: 0,
    });
    expect(created.id).toBeUndefined();
    expect(created.password).toBeUndefined();
    expect(created.salt).toBeUndefined();
    expect(created.isEmailConfirmed).toBeUndefined();
  });

  it.each([undefined, '', 'no-at-sign', { $ne: null }])('rejects user name %p', (userName) => {
    expect(() => buildNewLogin({ userName }, null, null)).toThrow(BadRequestException);
  });

  const request = (id: number, coutryId = 5) => ({ userName: 'a@b.org', userType: { id }, coutryId, insId: 3 });

  it('needs a signed-in user manager for any chosen user type', () => {
    expect(() => buildNewLogin(request(11), MASTER, null)).toThrow(UnauthorizedException);
    expect(() => buildNewLogin(request(2), COUNTRY_USER, login(COUNTRY_USER, 5))).toThrow(ForbiddenException);
  });

  it('lets a manager create users of their own country only', () => {
    const actor = login(COUNTRY_ADMIN, 5);
    expect(buildNewLogin(request(2), COUNTRY_USER, actor)).toMatchObject({ coutryId: 5, insId: 3, userType: COUNTRY_USER });
    expect(() => buildNewLogin(request(2, 6), COUNTRY_USER, actor)).toThrow(ForbiddenException);
  });

  it('keeps Master Admin and Country Admin for Master Admins', () => {
    const actor = login(COUNTRY_ADMIN, 5);
    expect(() => buildNewLogin(request(11), MASTER, actor)).toThrow(ForbiddenException);
    expect(() => buildNewLogin(request(1), COUNTRY_ADMIN, actor)).toThrow(ForbiddenException);
    expect(buildNewLogin(request(1), COUNTRY_ADMIN, login(MASTER, null)).userType).toBe(COUNTRY_ADMIN);
  });

  it('rejects an unknown user type', () => {
    expect(() => buildNewLogin(request(99), null, login(MASTER, null))).toThrow(BadRequestException);
  });
});
