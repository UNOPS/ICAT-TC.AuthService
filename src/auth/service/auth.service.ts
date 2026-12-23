import { HttpService } from '@nestjs/axios';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { randomInt } from 'crypto';
import { JwtService } from '@nestjs/jwt';
import { LoginProfile, ProfileStatus } from 'src/login-profile/entities/loginProfile.entity';
import { LoginProfileService } from 'src/login-profile/service/loginProfile.service';
import { LoginRes } from 'src/shared/dto/loginRes.dto';
import { ValidatedProfileDto } from 'src/shared/dto/validatedProfile.credential.dto';
import { EmailService } from 'src/shared/email.service';
import { RecordStatus } from 'src/shared/entities/base.tracking.entity';
import { RefreshReqRes } from '../dto/refreshReqRes.dto';
import * as bcript from 'bcrypt';
import { ConfigService } from '@nestjs/config';
import { getServiceAuthHeaders } from 'src/auth/utils/api-key.util';

/** `firstName` comes from the public forgot-password query, so it must not be able to add markup to our e-mail. */
function escapeHtml(value: string): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** How long after a correct OTP the new password can be set. */
const RESET_WINDOW_MS = 10 * 60_000;

@Injectable()
export class AuthService {

  constructor(
    private loginProfileService: LoginProfileService,
    private jwtService: JwtService,
    private emailService: EmailService,
    private httpService: HttpService,
    private readonly configService: ConfigService,
  ) {
  }

  async validateLoginProfile(username: string, pass: string): Promise<ValidatedProfileDto> {
    return await this.loginProfileService.validateLoginProfile(username, pass);
  }

  private getAcceesToken(payload: any): string {
    return this.jwtService.sign(payload);
  }

  private getRefreshToken(payload: any) {
    return this.jwtService.sign({ ...payload, refresh: true }, { expiresIn: process.env.JWT_REFRESH_EXPIRATION_TIME, secret: process.env.JWT_REFRESH_KEY });
  }

  private async verifyRefreshToken(token: string, loginProfileId: string): Promise<void> {
    let payload: { sub?: string };
    try {
      payload = await this.jwtService.verifyAsync(token, { secret: process.env.JWT_REFRESH_KEY });
    } catch {
      throw new UnauthorizedException();
    }
    if (payload.sub !== loginProfileId) {
      throw new UnauthorizedException();
    }
  }

  /**
   * New access token with the same claims as a login, read again from the
   * database: a deactivated user can't keep a session alive, and MainWeb and
   * MainService need the `role`, country and institution claims.
   */
  async refresh(refreshReq: RefreshReqRes, loginProfile: ValidatedProfileDto): Promise<RefreshReqRes> {
    await this.verifyRefreshToken(refreshReq.token, loginProfile.id);
    const user = await this.loginProfileService.getById(loginProfile.id);
    if (!user || user.status !== RecordStatus.Active) {
      throw new UnauthorizedException();
    }
    refreshReq.token = this.getAcceesToken(await this.buildPayload(user));
    return refreshReq;
  }

  private async buildPayload(user: LoginProfile) {
    // Logins without a country (Master Admin, External) read country 1's sectors but get countryId 0.
    const countryId = user.coutryId || 1;
    const url = process.env.MAIN_HOST + '/country/country1?countryId=' + countryId;
    const response = await this.httpService.get(url, { headers: getServiceAuthHeaders() }).toPromise();
    const sectors: { id: number }[] = response.data?.countrysector ?? [];

    return {
      username: user.userName,
      sub: user.id,
      role: user.userType,
      countryId: user.coutryId || 0,
      insId: user.coutryId ? user.insId : 1,
      sectorId: sectors.map((s) => s.id),
    };
  }

  async login(loginProfile: ValidatedProfileDto): Promise<LoginRes> {
    const user = await this.loginProfileService.getById(loginProfile.id);
    if (!user.isEmailConfirmed) {
      return {
        accessToken: '',
        refreshToken: '',
        loginProfileId: '',
        roles: loginProfile.roles,
        isEmailConfirmed: user.isEmailConfirmed
      };
    }

    const payload = await this.buildPayload(user);
    return {
      accessToken: this.getAcceesToken(payload),
      refreshToken: this.getRefreshToken(payload),
      loginProfileId: loginProfile.id,
      roles: loginProfile.roles,
      isEmailConfirmed: user.isEmailConfirmed
    };
  }

  async forgotPasswordRequest(userName: string, firstName: string): Promise<boolean> {

    const profile = await this.loginProfileService.getByUserName(userName);
    const canReset = [ProfileStatus.Active, ProfileStatus.Resetting, ProfileStatus.OTPValidated].includes(profile.profileState);
    if (canReset && profile.status === RecordStatus.Active) {
      profile.profileState = ProfileStatus.Resetting;
      profile.otp = randomInt(100000, 1000000);
      profile.otpExpireAt = new Date(new Date().getTime() + 5 * 60000);
      await this.loginProfileService.update(profile.id, profile)

      let emailTemplate = ' <p>Dear ' + escapeHtml(firstName) + ',</p>' +
        '<p>' +
        'You recently requested to reset the password for your account in TC toolkit. Here is your OTP : ' + profile.otp + '.' +
        '<br/><br/>If you did not request a password reset, please ignore this email. ' +
        '</p>' +
        '<p> Best regards,<br/>' +
        '<p>Software support team</p>';

      this.emailService.send(userName, 'OTP for password reset', emailTemplate);
      return true;
    } else {
      return false;
    }
  }

  async checkOTP(userName: string, otp: number): Promise<{ status: boolean, message: string }> {
    const profile = await this.loginProfileService.getByUserName(userName);
    let now = new Date();
    let exp = profile.otpExpireAt;
    let diff = exp.getTime() - now.getTime();
    if (profile.profileState === ProfileStatus.Resetting && profile.otp === otp && diff > 0) {
      profile.otp = 0;
      profile.profileState = ProfileStatus.OTPValidated;
      profile.otpExpireAt = new Date(now.getTime() + RESET_WINDOW_MS);
      await this.loginProfileService.update(profile.id, profile);
      return { status: true, message: '' };
    } else {
      let m = "";
      if (profile.otp !== otp) {
        m = "OTP is not matching"
      } else if (diff < 0) {
        m = "OTP is expired"
      }
      return { status: false, message: m };
    }
  }

  async reset(username: string, pass: string) {
    const profile = await this.loginProfileService.getByUserName(username);
    // A validated OTP is only good for a limited time.
    if (profile.profileState === ProfileStatus.OTPValidated && profile.otpExpireAt > new Date()) {
      profile.password = pass;
      profile.profileState = ProfileStatus.Active;
      await this.loginProfileService.updateLoginProfile(profile);
      return true;
    }

    return false;
  }


  async resetOwn(username: string, pass: string, code: string) {
    const profile = await this.loginProfileService.getByUserName(username);
    if (!profile || !profile.salt || !code) {
      return false;
    }
    const hashPassword = await bcript.hash(code, profile.salt);

    if (hashPassword == profile.password) {
      profile.password = pass;
      profile.profileState = ProfileStatus.Active;
      await this.loginProfileService.updateLoginProfile(profile);

      let fullUrl = process.env.MAIN_HOST + '/users/findUserByEmail/' + username;
      const user = await (await this.httpService.get(fullUrl, { headers: getServiceAuthHeaders() }).toPromise()).data;
      const name = user ? user.firstName + " " + user.lastName : 'user';
      let url = `${this.configService.get('WEB_SERVER_LOGIN')}`;
      var template =
        'Dear ' + name + "," +
        ' <br/><br/>The password for your TC toolkit account ' + username + ' has been set.' +
        ' <br/><br/>To log in to the system, please visit the following link : ' + ' <a href="' + url + '">' + 'System login.' + '</a>' +
        '<br/><br/>If you did not make this change, please contact your TC toolkit administrator.' +
        '<br/><br/>Best regards, <br/>Software support team';

      this.emailService.send(
        username,
        'Your TC toolkit password has been set',
        template,
      );
      return true;
    }

    return false;
  }
}
