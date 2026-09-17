import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { connect, type AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { PlatformRealmGuard } from './platform-realm.guard';
import { PlatformTenantsController } from './platform-tenants.controller';
import { PlatformTenantsService } from './platform-tenants.service';

/**
 * Raw sockets, not supertest, and deliberately so: supertest cannot emit an absolute-form request
 * line, so the bypass this file exists for is invisible to it.
 *
 * HTTP/1.1 permits `GET http://host/path HTTP/1.1` (RFC 9112 §3.2.2 absolute-form — mandatory for
 * proxies, and any client may send it). Node puts the whole URI in `req.url`, Express copies that
 * to `req.originalUrl`, but routes on the parsed pathname. A realm guard classifying on
 * `originalUrl` therefore saw `http://...`, concluded "not a platform route", and let a
 * non-operator realm straight through to the inventory.
 *
 * Measured against this exact harness before the fix: normal form 403, absolute form **200 OK**,
 * absolute + uppercase **200 OK**, downstream service invoked **twice**.
 */

const OPERATOR_REALM = 'veyviz-staging';

function rawRequest(port: number, requestLine: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => {
      socket.write(
        `${requestLine}\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`,
      );
    });
    let received = '';
    socket.on('data', (chunk) => {
      received += chunk.toString('utf8');
    });
    socket.on('end', () => resolve(received.split('\r\n')[0] ?? ''));
    socket.on('error', reject);
  });
}

describe('PlatformRealmGuard absolute-form request line', () => {
  const service = { listTenants: jest.fn() };
  const originalRealm = process.env.PLATFORM_OPERATOR_REALM;
  let app: INestApplication;
  let port: number;
  let currentUser: Partial<RequestUser> | undefined;

  beforeAll(async () => {
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
    const moduleRef = await Test.createTestingModule({
      controllers: [PlatformTenantsController],
      providers: [
        { provide: PlatformTenantsService, useValue: service },
        { provide: APP_GUARD, useClass: PlatformRealmGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    // Stands in for OidcGuard, which has already verified the token by the time the realm gate runs.
    app.use(
      (
        req: { user?: Partial<RequestUser> },
        _res: unknown,
        next: () => void,
      ) => {
        req.user = currentUser;
        next();
      },
    );
    await app.listen(0);
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app.close();
    if (originalRealm === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
    else process.env.PLATFORM_OPERATOR_REALM = originalRealm;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    service.listTenants.mockResolvedValue({ items: [] });
    currentUser = {
      tenantId: 'kgf-studio',
      permissions: ['platform.tenants.view'],
      roles: ['admin'],
    };
  });

  it('refuses a non-operator realm on the ordinary origin-form request line', async () => {
    const status = await rawRequest(port, 'GET /api/platform/tenants HTTP/1.1');

    expect(status).toContain('403');
    expect(service.listTenants).not.toHaveBeenCalled();
  });

  it('refuses a non-operator realm sending an absolute-form request line', async () => {
    const status = await rawRequest(
      port,
      `GET http://127.0.0.1:${port}/api/platform/tenants HTTP/1.1`,
    );

    // This returned 200 before the fix.
    expect(status).toContain('403');
    expect(service.listTenants).not.toHaveBeenCalled();
  });

  it('refuses absolute-form combined with an uppercase path', async () => {
    const status = await rawRequest(
      port,
      `GET http://127.0.0.1:${port}/API/PLATFORM/TENANTS HTTP/1.1`,
    );

    // Both evasions at once: absolute-form to dodge the prefix match, uppercase to dodge it again
    // if the lowercase normalisation were ever dropped. This returned 200 before the fix.
    expect(status).toContain('403');
    expect(service.listTenants).not.toHaveBeenCalled();
  });

  it('still admits the operator realm through an absolute-form request line', async () => {
    currentUser = { tenantId: OPERATOR_REALM, permissions: [], roles: [] };

    const status = await rawRequest(
      port,
      `GET http://127.0.0.1:${port}/api/platform/tenants HTTP/1.1`,
    );

    // The fix must not turn a legitimate proxy-style request into a refusal.
    expect(status).toContain('200');
    expect(service.listTenants).toHaveBeenCalledTimes(1);
  });
});
