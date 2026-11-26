import { ClientProxyFactory } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import { createInternalTcpClient } from './internal-tcp-client';

jest.mock('@nestjs/microservices', () => ({ ClientProxyFactory: { create: jest.fn() }, Transport: { TCP: 'tcp' } }));
jest.mock('node:fs', () => ({ existsSync: jest.fn(), readFileSync: jest.fn() }));

describe('credential-bearing internal TCP client TLS', () => {
  const saved = { ...process.env };
  const config = { hostEnvKeys: ['TEST_OWNER_HOST'], portEnvKeys: ['TEST_OWNER_PORT'],
    defaultHost: 'owner-service', defaultPort: 7013, tlsRequired: true };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = 'test';
    delete process.env.TEST_OWNER_HOST;
    delete process.env.TEST_OWNER_PORT;
    delete process.env.TEST_OWNER_TLS_ENABLED;
    delete process.env.INTERNAL_SERVICE_TLS_ENABLED;
    jest.mocked(existsSync).mockReturnValue(true);
    jest.mocked(readFileSync).mockReturnValue(Buffer.from('fixture-ca'));
  });
  afterEach(() => { process.env = { ...saved }; });

  it.each(['false', '0', 'off'])('rejects effective global TLS disable %s before creating a client', value => {
    process.env.INTERNAL_SERVICE_TLS_ENABLED = value;
    expect(() => createInternalTcpClient(config)).toThrow('TLS is required');
    expect(ClientProxyFactory.create).not.toHaveBeenCalled();
  });
  it('rejects the effective owner-specific disable despite global TLS', () => {
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'true';
    process.env.TEST_OWNER_TLS_ENABLED = 'false';
    expect(() => createInternalTcpClient(config)).toThrow('TLS is required');
    expect(ClientProxyFactory.create).not.toHaveBeenCalled();
  });
  it('rejects a missing CA even in a test process', () => {
    jest.mocked(existsSync).mockReturnValue(false);
    expect(() => createInternalTcpClient(config)).toThrow('missing or unreadable');
    expect(ClientProxyFactory.create).not.toHaveBeenCalled();
  });
  it('preserves existing optional-client test fallback and explicitly disabled behavior', () => {
    jest.mocked(existsSync).mockReturnValue(false);
    createInternalTcpClient({ ...config, tlsRequired: false });
    expect(ClientProxyFactory.create).toHaveBeenLastCalledWith({ transport: 'tcp',
      options: { host: 'owner-service', port: 7013, tlsOptions: undefined } });
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
    createInternalTcpClient({ ...config, tlsRequired: false });
    expect(ClientProxyFactory.create).toHaveBeenLastCalledWith({ transport: 'tcp',
      options: { host: 'owner-service', port: 7013, tlsOptions: undefined } });
  });
  it('requires certificate and hostname verification on the strict client', () => {
    createInternalTcpClient(config);
    expect(ClientProxyFactory.create).toHaveBeenCalledWith({ transport: 'tcp', options: {
      host: 'owner-service', port: 7013, tlsOptions: { ca: [Buffer.from('fixture-ca')],
        minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: 'owner-service' } } });
  });

  it('reads only the scoped CA when one is supplied and refuses a missing scoped file', () => {
    const tlsCaFile = '/run/ledger-ticketing-trust/ca.crt';
    jest.mocked(existsSync).mockImplementation(path => path === tlsCaFile);
    createInternalTcpClient({ ...config, tlsCaFile });
    expect(readFileSync).toHaveBeenCalledWith(tlsCaFile);
    jest.mocked(existsSync).mockImplementation(path => path !== tlsCaFile);
    expect(() => createInternalTcpClient({ ...config, tlsCaFile })).toThrow('missing or unreadable');
    expect(ClientProxyFactory.create).toHaveBeenCalledTimes(1);
  });
});
