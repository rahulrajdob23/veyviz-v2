import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { of } from 'rxjs';
import { MobileOwnerClients } from './internal-tcp-client';

jest.mock('node:fs', () => ({ existsSync: jest.fn(() => true), readFileSync: jest.fn(() => Buffer.from('fixture-ca')) }));

it('reads the published catalog over the inherited token and verified Tenancy TLS endpoint', async () => {
  const keys = ['INTERNAL_SERVICE_TOKEN', 'INTERNAL_SERVICE_TOKEN_FILE', 'INTERNAL_SERVICE_TLS_ENABLED', 'INTERNAL_SERVICE_CA_CERT_FILE', 'TENANCY_SERVICE_HOST', 'TENANCY_HOST', 'TENANCY_SERVICE_PORT', 'TENANCY_PORT', 'TENANCY_SERVICE_TLS_ENABLED', 'TENANCY_TLS_ENABLED'] as const;
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env.INTERNAL_SERVICE_TOKEN = 'fixture-internal';
  process.env.INTERNAL_SERVICE_TLS_ENABLED = 'true';
  const send = jest.fn(() => of(null));
  const close = jest.fn();
  const create = jest.spyOn(ClientProxyFactory, 'create').mockReturnValue({ send, close } as never);
  const clients = new MobileOwnerClients();
  try {
    await expect(clients.send('tenancy', 'tenancy.catalog.get', { tenantId: 'platform' })).resolves.toBeNull();
    expect(create).toHaveBeenCalledWith({ transport: Transport.TCP, options: {
      host: 'tenancy-service', port: 7015,
      tlsOptions: { ca: [Buffer.from('fixture-ca')], minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: 'tenancy-service' },
    } });
    expect(send).toHaveBeenCalledWith({ cmd: 'tenancy.catalog.get' }, { tenantId: 'platform', internalToken: 'fixture-internal' });
  } finally {
    await clients.onModuleDestroy();
    create.mockRestore();
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }
});
