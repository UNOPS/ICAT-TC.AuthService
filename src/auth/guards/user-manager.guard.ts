import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { isActiveUserManager } from 'src/login-profile/login-profile.policy';
import { LoginProfileService } from 'src/login-profile/service/loginProfile.service';

/** Checks the stored role, not the one in the token. */
@Injectable()
export class UserManagerGuard implements CanActivate {
  constructor(private readonly loginProfiles: LoginProfileService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const actor = request.user?.id
      ? await this.loginProfiles.getById(request.user.id)
      : null;
    if (!isActiveUserManager(actor)) {
      throw new ForbiddenException();
    }
    request.actor = actor;
    return true;
  }
}
