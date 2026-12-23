import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { LoginProfile } from '../entities/loginProfile.entity';
import { LoginProfileService } from '../service/loginProfile.service';
import { RecordStatus } from 'src/shared/entities/base.tracking.entity';
import { RoleService } from '../service/role.service';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EmailConfirmationService } from '../service/emailConfirmation.service';
import axios from 'axios';
import { UserType } from '../entities/role.entity';
import { Public } from 'src/auth/decorators/public.decorator';
import { getServiceAuthHeaders } from 'src/auth/utils/api-key.util';
import { ProductionDisabledGuard } from 'src/auth/guards/production-disabled.guard';
import { ServiceAuth } from 'src/auth/decorators/service-auth.decorator';
import { ServiceOnlyGuard } from 'src/auth/guards/service-only.guard';
import { OptionalJwtAuthGuard } from 'src/auth/guards/optional-jwt-auth.guard';
import { UserManagerGuard } from 'src/auth/guards/user-manager.guard';
import { assertCanManage, buildNewLogin } from '../login-profile.policy';
import {
  authThrottle,
  strictThrottle,
} from 'src/config/throttle.config';

// No @Crud() here: only the routes the apps use, each with its own access rule.
@Controller('login-profile')
export class LoginProfileController {

  constructor(
    public service: LoginProfileService,
    public roleService: RoleService,
    private readonly emailConfirmationService: EmailConfirmationService,
    @InjectRepository(LoginProfile)
    private readonly userRepository: Repository<LoginProfile>,
  ) { }

  @UseGuards(ProductionDisabledGuard)
  @Post('seed')
  async seed() {
    return await this.service.seed();
  }

  /** Toggles a login between active and inactive. `role` is the login's id; MainWeb calls it like this. */
  @UseGuards(UserManagerGuard)
  @Get('updateStatus')
  async updateStatus(
    @Query('role') id: string,
    @Request() request: { actor: LoginProfile },
  ): Promise<LoginProfile> {
    const lp = id ? await this.service.getById(id) : null;
    if (!lp) {
      throw new NotFoundException();
    }
    assertCanManage(request.actor, lp);

    if (lp.status === RecordStatus.Active) {
      lp.status = RecordStatus.InActive;
      await this.service.update(lp.id, lp);
    } else if (lp.status === RecordStatus.InActive) {
      lp.status = RecordStatus.Active;
      await this.service.update(lp.id, lp);
    }
    return lp;
  }

  /** Public for self-registration (External users); any other user type needs a signed-in user manager. */
  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Throttle(strictThrottle)
  @Post('createuser')
  async create(
    @Body() dto: LoginProfile,
    @Request() request: { user: { id: string } | null },
  ): Promise<LoginProfile> {
    try {
      const actor = request.user?.id ? await this.service.getById(request.user.id) : null;
      const typeId = Number(dto?.userType?.id);
      const type = typeId ? await this.roleService.findOne({ where: { id: typeId } }) : null;
      const login = buildNewLogin(dto, type, actor);

      const isEmailTaken = await this.service.isEmailTaken(login.userName);
      if (isEmailTaken) {
        throw new HttpException("Email is already taken!!", HttpStatus.BAD_REQUEST);
      }
      const lp = await this.service.addLoginProfile(login);
      await this.emailConfirmationService.sendVerificationLink(login.userName);
      return lp;
    } catch (err) {
      if (err instanceof HttpException) {
        throw err;
      }
      throw new InternalServerErrorException("Could not create the login for this email");
    }
  }

  @ServiceAuth()
  @UseGuards(ServiceOnlyGuard)
  @Post('syncuser')
  async syncCountry(
    @Body() dto: any,
  ): Promise<any> {
    const MainMethURL = process.env.MAIN_SERVICE_URL;
    try {
      const isEmailTaken = await this.service.isEmailTaken(dto.username);
      if (isEmailTaken) {
        let oldUser = await this.userRepository.findOne({ where: { userName: dto.username } })
        oldUser.status = dto.status;
        if (oldUser.coutryId == dto.country.id && oldUser.userType.id == 1) {
          await this.userRepository.save(oldUser);
          await axios.post(MainMethURL + '/users/syncuser', dto, {
            headers: getServiceAuthHeaders(),
          });
        }
        return { status: 'updated' };
      }
      if (dto.status !== RecordStatus.Active) {
        return { status: 'skipped' };
      }

      let ut = new UserType();
      ut.id = 1
      const response = await axios.post(MainMethURL + '/institution/syncins', dto, {
        headers: getServiceAuthHeaders(),
      });
      let data = new LoginProfile();
      data.id = dto.uniqueIdentification;
      data.userName = dto.username;
      data.coutryId = dto.country.id;
      data.status = dto.status;
      data.userType = ut;
      data.isEmailConfirmed = false;
      data.insId = await response.data.id;

      const lp = await this.service.addLoginProfile(data);
      await this.emailConfirmationService.sendVerificationLink(data.userName);

      dto.id = lp.id;
      dto.ins = response.data;
      dto.userType = ut;
      await axios.post(MainMethURL + '/users/syncuser', dto, {
        headers: getServiceAuthHeaders(),
      });
      return { status: 'created' };
    } catch (err) {
      throw new InternalServerErrorException(`Failed to sync user ${dto?.username}`, { cause: err });
    }
  }

  @ServiceAuth()
  @UseGuards(ServiceOnlyGuard)
  @Post('admin-reset')
  async adminReset(@Body() body: { userName: string }) {
    const lp = await this.service.getByUserName(body.userName);
    if (!lp || lp.status !== RecordStatus.Active) {
      throw new HttpException('No active login found for this user', HttpStatus.NOT_FOUND);
    }
    await this.emailConfirmationService.sendTemporaryCode(lp.userName, 'Reset your TC toolkit password');
    return { status: true };
  }

  @ServiceAuth()
  @UseGuards(ServiceOnlyGuard)
  @Delete('admin-delete')
  async adminDelete(@Query('id') id: string) {
    await this.service.hardDelete(id);
    return { status: true };
  }

  @Public()
  @Throttle(authThrottle)
  @Get('isUserAvailable/:userName')
  async isUserAvailable(@Param('userName') userName: string): Promise<boolean> {
    return await this.service.isUserAvailable(userName);
  }
}
