import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { RecordStatus } from 'src/shared/entities/base.tracking.entity';
import { LoginProfile } from './entities/loginProfile.entity';
import { LoginRole, UserType } from './entities/role.entity';

/** user_type row given to people who register themselves. */
export const EXTERNAL_USER_TYPE_ID = 12;

/** Roles that get the Users menu in MainWeb; MainService's changeStatus allows the same ones. */
export const USER_MANAGER_ROLES: string[] = [
  LoginRole.MASTER_ADMIN,
  LoginRole.Country_Admin,
  LoginRole.Sector_Admin,
  LoginRole.MRV_Admin,
  LoginRole.Institution_Admin,
  LoginRole.Data_Collection_Team,
];

/** The only fields a caller may choose when a login is created. */
export interface NewLoginRequest {
  userName?: unknown;
  coutryId?: unknown;
  insId?: unknown;
  userType?: { id?: unknown };
}

export function isActiveUserManager(actor: LoginProfile | null | undefined): boolean {
  return (
    actor?.status === RecordStatus.Active &&
    USER_MANAGER_ROLES.includes(actor.userType?.code)
  );
}

function isMasterAdmin(profile: LoginProfile): boolean {
  return profile.userType?.code === LoginRole.MASTER_ADMIN;
}

/** Country Admins are created through PMU (syncuser); MainWeb's user form never offers either role. */
const MASTER_ADMIN_ASSIGNED_ROLES: string[] = [LoginRole.MASTER_ADMIN, LoginRole.Country_Admin];

/** Everyone but a Master Admin manages logins of their own country only, and never a Master Admin. */
export function assertCanManage(actor: LoginProfile, target: LoginProfile): void {
  if (isMasterAdmin(actor)) {
    return;
  }
  if (isMasterAdmin(target) || !actor.coutryId || actor.coutryId !== target.coutryId) {
    throw new ForbiddenException();
  }
}

/**
 * Turns a create request into the login to save.
 *
 * With no user type it is a self-registration: always External, with no country
 * or institution. Any other type needs a signed-in user manager. Only the fields
 * below are copied: an `id` would overwrite an existing login, and `password` or
 * `isEmailConfirmed` would skip the e-mail check.
 */
export function buildNewLogin(
  request: NewLoginRequest,
  requestedType: UserType | null,
  actor: LoginProfile | null,
): LoginProfile {
  const userName = typeof request?.userName === 'string' ? request.userName.trim() : '';
  if (!/^[^\s@]+@[^\s@]+$/.test(userName)) {
    throw new BadRequestException('A valid email address is required');
  }

  const login = new LoginProfile();
  login.userName = userName;

  const typeId = request.userType?.id;
  if (typeId === undefined || typeId === null) {
    login.userType = { id: EXTERNAL_USER_TYPE_ID } as UserType;
    login.coutryId = 0;
    login.insId = 0;
    return login;
  }

  if (!actor) {
    throw new UnauthorizedException();
  }
  if (!isActiveUserManager(actor)) {
    throw new ForbiddenException();
  }
  if (!requestedType) {
    throw new BadRequestException('Unknown user type');
  }

  login.userType = requestedType;
  login.coutryId = toId(request.coutryId);
  login.insId = toId(request.insId);
  assertCanManage(actor, login);
  if (!isMasterAdmin(actor) && MASTER_ADMIN_ASSIGNED_ROLES.includes(requestedType.code)) {
    throw new ForbiddenException();
  }
  return login;
}

function toId(value: unknown): number | null {
  const id = Number(value);
  return value !== null && value !== undefined && Number.isInteger(id) ? id : null;
}
