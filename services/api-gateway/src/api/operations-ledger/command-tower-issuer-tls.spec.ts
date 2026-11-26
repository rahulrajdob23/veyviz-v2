import { createHash, X509Certificate } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { open } from 'node:fs/promises';
import { request } from 'node:https';
import { Readable } from 'node:stream';
import { createPinnedCommandTowerIssuerFetch } from './command-tower-issuer-tls';

jest.mock('node:crypto', () => ({ ...jest.requireActual('node:crypto'), X509Certificate: jest.fn() }));
jest.mock('node:fs/promises', () => ({ open: jest.fn() }));
jest.mock('node:https', () => ({ request: jest.fn() }));

const endpoint = 'https://command-tower-issuer.veyviz-staging.svc.cluster.local:9443/keycloak/realms/test/veyviz-command-tower-issuer/core-k8s-v3';
const ca = Buffer.from('-----BEGIN CERTIFICATE-----\nZml4dHVyZS1jYQ==\n-----END CERTIFICATE-----\n');
const pin = createHash('sha256').update(ca).digest('hex');
const init = {
  method: 'POST' as const,
  redirect: 'error' as const,
  signal: new AbortController().signal,
  headers: { authorization: 'Bearer fixture-proof', 'content-type': 'application/json' },
  body: '{"version":3}',
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(X509Certificate).mockImplementation(() => ({ ca: true }) as X509Certificate);
  jest.mocked(open).mockResolvedValue({
    stat: async () => ({ isFile: () => true, size: ca.length }),
    read: async (output: Buffer) => ({ bytesRead: ca.copy(output) }),
    close: async () => undefined,
  } as never);
});

it('sends only the exact issuer request with the mounted CA and strict HTTPS trust', async () => {
  const response = Object.assign(Readable.from([Buffer.from('fixture-assertion')]), {
    statusCode: 200, headers: { 'content-type': 'application/jwt' },
  });
  const end = jest.fn();
  jest.mocked(request).mockImplementation(((_endpoint: unknown, _options: unknown, callback: (message: typeof response) => void) => {
    end.mockImplementationOnce(() => callback(response));
    return Object.assign(new EventEmitter(), { end });
  }) as unknown as typeof request);

  const result = await createPinnedCommandTowerIssuerFetch(endpoint, pin)(endpoint, init);
  expect(open).toHaveBeenCalledWith('/run/veyviz/command-tower-core/issuer-ca.crt', 'r');
  expect(request).toHaveBeenCalledWith(endpoint, {
    method: 'POST', agent: false, rejectUnauthorized: true, minVersion: 'TLSv1.2', ca,
    headers: { ...init.headers, 'content-length': Buffer.byteLength(init.body) },
    signal: init.signal,
  }, expect.any(Function));
  expect(end).toHaveBeenCalledWith(init.body);
  expect(result).toMatchObject({ url: endpoint, redirected: false, status: 200 });
  expect(result.headers.get('content-type')).toBe('application/jwt');
  await expect(result.body?.getReader().read()).resolves.toMatchObject({ done: false });
});

it('does not connect for other endpoints, missing CA, wrong pins or non-CA certificates', async () => {
  const fetch = createPinnedCommandTowerIssuerFetch(endpoint, pin);
  await expect(fetch(endpoint + '?other=1', init)).rejects.toThrow('endpoint was refused');
  expect(open).not.toHaveBeenCalled();
  await expect(createPinnedCommandTowerIssuerFetch(endpoint, 'a'.repeat(64))(endpoint, init)).rejects.toThrow('CA pin');
  jest.mocked(open).mockRejectedValueOnce(new Error('mount missing'));
  await expect(fetch(endpoint, init)).rejects.toThrow('mount missing');
  jest.mocked(X509Certificate).mockImplementationOnce(() => ({ ca: false }) as X509Certificate);
  await expect(fetch(endpoint, init)).rejects.toThrow('CA pin');
  expect(request).not.toHaveBeenCalled();
});
