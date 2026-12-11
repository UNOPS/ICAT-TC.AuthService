import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { CreateUserDto } from 'src/shared/dto/create-user.dto';
import { getServiceAuthHeaders } from 'src/auth/utils/api-key.util';
import { describeError, logStructured } from 'src/shared/structured-log';

const MANAGEMENT_URL = process.env.MAIN_SERVICE_URL;

@Injectable()
export class UserService {
  constructor(private httpService: HttpService) {}

  /**
   * Fire-and-forget, as before; a failure is logged instead of being left to
   * RxJS, which rethrows an unhandled error as an uncaught exception.
   */
  initMasterAdmin(dto: CreateUserDto, _token: string) {
    const url = `${MANAGEMENT_URL}/users/add-master-admin`;
    this.httpService
      .post(url, dto, { headers: getServiceAuthHeaders() })
      .subscribe({
        error: (error) => logStructured('ERROR', 'Could not create the Master Admin user in MainService', {
          component: 'master-admin-seed',
          error: describeError(error),
        }),
      });
  }
}
