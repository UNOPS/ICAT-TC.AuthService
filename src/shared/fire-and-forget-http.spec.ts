import { config, throwError } from 'rxjs';
import { AuthController } from '../auth/controller/auth.controller';
import { UserService } from '../management/service/user.service';

/**
 * AuthController.log() and UserService.initMasterAdmin() post to another service
 * without waiting. A failed post must be logged, not left to RxJS, which rethrows an
 * unhandled error as an uncaught exception and exits the process.
 */
describe('fire-and-forget HTTP calls', () => {
  const originalOnUnhandledError = config.onUnhandledError;
  let onUnhandledError: jest.Mock;
  let stderr: string[];
  let writeSpy: jest.SpyInstance;

  function failingPost() {
    const error: any = new Error('connect ECONNREFUSED');
    error.isAxiosError = true;
    error.code = 'ECONNREFUSED';
    error.config = { method: 'post', url: 'https://other.example/path', headers: { 'api-key': 'service-key-value' } };
    return jest.fn(() => throwError(() => error));
  }

  beforeEach(() => {
    onUnhandledError = jest.fn();
    config.onUnhandledError = onUnhandledError;
    stderr = [];
    writeSpy = jest.spyOn(process.stderr, 'write').mockImplementation((chunk: any) => {
      stderr.push(String(chunk));
      return true;
    });
  });

  afterEach(() => {
    config.onUnhandledError = originalOnUnhandledError;
    writeSpy.mockRestore();
  });

  it('AuthController.log logs a failed audit post', () => {
    const controller = new AuthController(null, null, { post: failingPost() } as any);

    controller.log({ description: 'User login', actionStatus: 'Logged in', userName: 'someone' });

    expect(onUnhandledError).not.toHaveBeenCalled();
    expect(JSON.parse(stderr.join('').trim())).toMatchObject({
      severity: 'ERROR',
      component: 'audit-log',
      audit: { description: 'User login', actionStatus: 'Logged in' },
      error: { code: 'ECONNREFUSED' },
    });
    expect(stderr.join('')).not.toContain('service-key-value');
    expect(stderr.join('')).not.toContain('someone');
  });

  it('UserService.initMasterAdmin logs a failed post', () => {
    const service = new UserService({ post: failingPost() } as any);

    service.initMasterAdmin({} as any, 'Bearer token');

    expect(onUnhandledError).not.toHaveBeenCalled();
    expect(JSON.parse(stderr.join('').trim())).toMatchObject({ severity: 'ERROR', component: 'master-admin-seed' });
    expect(stderr.join('')).not.toContain('service-key-value');
  });
});
