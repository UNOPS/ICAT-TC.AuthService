import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { RecordStatus } from 'src/shared/entities/base.tracking.entity';
import { LoginProfile } from './entities/loginProfile.entity';
import { LoginRole, UserType } from './entities/role.entity';

export const EXTERNAL_USER_TYPE_ID = 12;

export const USER_MANAGER_ROLES: string[] = [
  LoginRole.MASTER_ADMIN,
  LoginRole.Country_Admin,
  LoginRole.Sector_Admin,
  LoginRole.MRV_Admin,
  LoginRole.Institution_Admin,
  LoginRole.Data_Collection_Team,
];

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

const MASTER_ADMIN_ASSIGNED_ROLES: string[] = [LoginRole.MASTER_ADMIN, LoginRole.Country_Admin];

export function assertCanManage(actor: LoginProfile, target: LoginProfile): void {
  if (isMasterAdmin(actor)) {
    return;
  }
  if (isMasterAdmin(target) || !actor.coutryId || actor.coutryId !== target.coutryId) {
    throw new ForbiddenException();
  }
}

/** No user type means self-registration: always External. */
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
