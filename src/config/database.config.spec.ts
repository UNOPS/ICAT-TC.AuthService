import { databaseConnection } from './database.config';

describe('databaseConnection', () => {
  const saved = process.env;

  beforeEach(() => {
    process.env = { ...saved };
    ['SOCKET_PATH', 'DATABASE_HOST', 'DATABASE_PORT', 'DATABASE_SSL_CA'].forEach((k) => delete process.env[k]);
  });
  afterAll(() => {
    process.env = saved;
  });

  it('uses only the socket when SOCKET_PATH is set', () => {
    process.env.SOCKET_PATH = '/cloudsql/x';
    process.env.DATABASE_HOST = 'localhost';
    expect(databaseConnection()).toEqual({ socketPath: '/cloudsql/x' });
  });

  it('verifies the server when a CA is set', () => {
    process.env.DATABASE_HOST = '127.0.0.1';
    process.env.DATABASE_SSL_CA = 'a\\nb';
    const options = databaseConnection();
    expect(options.ssl).toEqual({ ca: 'a\nb', rejectUnauthorized: true });
    expect(options.extra).toBeUndefined();
  });

  it('allows public key retrieval on loopback only', () => {
    process.env.DATABASE_HOST = 'localhost';
    expect(databaseConnection().extra).toEqual({ allowPublicKeyRetrieval: true });
    process.env.DATABASE_HOST = '10.0.0.5';
    expect(databaseConnection().extra).toBeUndefined();
  });
});
