import { CAPABILITY_PACK_CATALOG } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { tenantCapabilityAccess } from './tenant-capability-access';
import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { connect, type AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { MobileAvailabilityGuard } from '../api/mobile/mobile-availability.guard';
import { LegalService } from '../api/legal/legal.service';
import { readRequestPath } from '../common/request-audit';
import { LegalAcceptanceGuard } from './legal-acceptance.guard';
import { PermissionsGuard } from './permissions.guard';
import { PermissionsResolverService } from './permissions-resolver.service';
import { RequirePermission } from './permissions.decorator';
import type { RequestUser } from './types';

/**
 * Raw sockets, not supertest, and deliberately so: **supertest cannot emit an absolute-form
 * request line**, so every bug this file exists for is invisible to it.
 *
 * HTTP/1.1 permits `GET http://host/path HTTP/1.1` (RFC 9112 §3.2.2 absolute-form — mandatory for
 * proxies, and any client may send it). Node puts the whole URI in `req.url`, Express copies it to
 * `req.originalUrl`, but Express *routes* on the parsed pathname. Anything classifying on
 * `originalUrl` or `url` therefore sees `http://...` and concludes the request is not that route,
 * while the router has already sent it to the controller.
 *
 * `platform-realm.absolute-form.spec.ts` covers the same shape for the realm gate. This file
 * covers the four other classifiers that were reading the request line.
 */

const HOST = '127.0.0.1';

/** Returns the status line plus the response body, so a 428 payload can be inspected. */
function rawRequest(
  port: number,
  requestLine: string,
  extraHeaders: string[] = [],
): Promise<{ status: string; body: string }> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, HOST, () => {
      socket.write(
        [
          requestLine,
          `Host: ${HOST}:${port}`,
          'Connection: close',
          ...extraHeaders,
          '',
          '',
        ].join('\r\n'),
      );
    });
    let received = '';
    socket.on('data', (chunk) => {
      received += chunk.toString('utf8');
    });
    socket.on('end', () => {
      const [head, ...rest] = received.split('\r\n\r\n');
      resolve({
        status: head?.split('\r\n')[0] ?? '',
        body: rest.join('\r\n\r\n'),
      });
    });
    socket.on('error', reject);
  });
}

function userMiddleware(read: () => Partial<RequestUser> | undefined) {
  // Stands in for OidcGuard, which has already verified the token by the time these guards run.
  return (
    req: { user?: Partial<RequestUser> },
    _res: unknown,
    next: () => void,
  ) => {
    req.user = read();
    next();
  };
}

describe('the premise: what a real request object looks like under an absolute-form request line', () => {
  // Everything else in this file asserts an OUTCOME, which only proves the fix if the two sources
  // really do disagree on the wire. This block measures that disagreement on a live request
  // object captured out of Express, and applies the OLD expression to it. Without this, the tests
  // below would still pass if Express started normalising `originalUrl` and the whole fix became
  // a no-op.
  //
  // It also stands in for the mutation check: rather than reverting the source and watching the
  // suite go red, the pre-fix expression is evaluated here against the same object the guards see.
  @Controller()
  class Routes {
    @Get('/api/dashboard/snapshot')
    snapshot() {
      return { ok: true };
    }
  }

  let captured: Record<string, unknown> | undefined;
  let app: INestApplication;
  let port: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [Routes],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use((req: Record<string, unknown>, _res: unknown, next: () => void) => {
      captured = req;
      next();
    });
    await app.listen(0);
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app.close();
  });

  it('routes on the pathname while originalUrl and url keep the whole URI', async () => {
    await rawRequest(
      port,
      `GET http://${HOST}:${port}/api/dashboard/snapshot HTTP/1.1`,
    );

    const req = captured as {
      originalUrl?: string;
      url?: string;
      path?: string;
    };
    const absolute = `http://${HOST}:${port}/api/dashboard/snapshot`;

    expect(req.originalUrl).toBe(absolute);
    expect(req.url).toBe(absolute);
    expect(req.path).toBe('/api/dashboard/snapshot');

    // The OLD source, evaluated against the real object. This is the exact expression that was in
    // legal-acceptance.guard.ts, permissions.guard.ts, request-audit.ts and (in `req.url` form)
    // oidc.guard.ts and mobile-availability.guard.ts.
    const preFixPath =
      (req.originalUrl ?? req.url ?? '').split('?')[0]?.trim().toLowerCase() ||
      '/';
    expect(preFixPath).toBe(absolute);
    // ...and here is the defect, in one line: the exemption test the legal guard runs.
    expect(preFixPath.startsWith('/api/')).toBe(false);

    // The current source, same object, agrees with the router.
    expect(readRequestPath(req)).toBe('/api/dashboard/snapshot');
    expect(readRequestPath(req)!.startsWith('/api/')).toBe(true);
  });

  it('reaches the controller either way, which is why classifying on the request line is unsafe', async () => {
    const originForm = await rawRequest(
      port,
      'GET /api/dashboard/snapshot HTTP/1.1',
    );
    const absoluteForm = await rawRequest(
      port,
      `GET http://${HOST}:${port}/api/dashboard/snapshot HTTP/1.1`,
    );

    // Express routes both to the same handler. A guard that decided otherwise was disagreeing
    // with the router about which route the request is on.
    expect(originForm.status).toContain('200');
    expect(absoluteForm.status).toContain('200');
  });
});

describe('LegalAcceptanceGuard under an absolute-form request line', () => {
  @Controller()
  class Routes {
    // Inside /api/, so the acceptance gate applies.
    @Get('/api/dashboard/snapshot')
    snapshot() {
      return { ok: true };
    }

    // Outside /api/, so the gate deliberately does NOT apply. This is the exemption whose
    // polarity the fix had to get right: "path unclassifiable" must decline the exemption, but a
    // path that is genuinely outside /api/ must keep it.
    @Get('/metrics')
    metrics() {
      return { ok: true };
    }
  }

  const legalService = { hasAcceptedAllRequiredDocuments: jest.fn() };
  let app: INestApplication;
  let port: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [Routes],
      providers: [
        { provide: LegalService, useValue: legalService },
        { provide: APP_GUARD, useClass: LegalAcceptanceGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(
      userMiddleware(() => ({
        sub: 'user-1',
        principalType: 'user',
        tenantId: 'kgf-studio',
        roles: ['viewer'],
        permissions: [],
        raw: {},
      })),
    );
    await app.listen(0);
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    legalService.hasAcceptedAllRequiredDocuments.mockResolvedValue(false);
  });

  it('428s a non-accepting user on the ordinary origin-form request line', async () => {
    const { status, body } = await rawRequest(
      port,
      'GET /api/dashboard/snapshot HTTP/1.1',
    );

    expect(status).toContain('428');
    expect(body).toContain('LEGAL_ACCEPTANCE_REQUIRED');
    expect(legalService.hasAcceptedAllRequiredDocuments).toHaveBeenCalledTimes(
      1,
    );
  });

  it('428s the same user sending an absolute-form request line', async () => {
    const { status, body } = await rawRequest(
      port,
      `GET http://${HOST}:${port}/api/dashboard/snapshot HTTP/1.1`,
    );

    // Before the fix this returned **200**: the guard read `req.originalUrl`, saw
    // `http://127.0.0.1:PORT/api/dashboard/snapshot`, failed `startsWith('/api/')`, took the
    // non-API exemption and never called the legal service at all.
    expect(status).toContain('428');
    expect(body).toContain('LEGAL_ACCEPTANCE_REQUIRED');
    expect(legalService.hasAcceptedAllRequiredDocuments).toHaveBeenCalledTimes(
      1,
    );
  });

  it('428s absolute-form combined with an uppercase path', async () => {
    const { status } = await rawRequest(
      port,
      `GET http://${HOST}:${port}/API/DASHBOARD/SNAPSHOT HTTP/1.1`,
    );

    expect(status).toContain('428');
  });

  it('keeps a genuinely non-/api/ path exempt, on both request-line forms', async () => {
    // The other direction, and the one a naive fail-closed fix breaks: this must stay 200. If
    // "could not classify" had been resolved as "gate it", every non-API route would 428.
    const originForm = await rawRequest(port, 'GET /metrics HTTP/1.1');
    const absoluteForm = await rawRequest(
      port,
      `GET http://${HOST}:${port}/metrics HTTP/1.1`,
    );

    expect(originForm.status).toContain('200');
    expect(absoluteForm.status).toContain('200');
    expect(legalService.hasAcceptedAllRequiredDocuments).not.toHaveBeenCalled();
  });

  it('keeps an allowlisted pre-acceptance path exempt on the absolute form', async () => {
    // `/api/legal/me` is inside /api/ but on ALLOWED_EXACT_PATHS. Absolute-form used to reach the
    // same answer for the wrong reason (nothing matched, so nothing was gated); it must now reach
    // it because the allowlist genuinely matched.
    const { status } = await rawRequest(
      port,
      `GET http://${HOST}:${port}/api/legal/me HTTP/1.1`,
    );

    // 404 from the router: this app declares no such route. The point is that it is not 428, so
    // the guard let it through to routing.
    expect(status).toContain('404');
    expect(legalService.hasAcceptedAllRequiredDocuments).not.toHaveBeenCalled();
  });
});

describe('PermissionsGuard and the policy-audit record under an absolute-form request line', () => {
  @Controller()
  class Routes {
    @Get('/api/live/cameras')
    @RequirePermission('camera.streams.read')
    cameras() {
      return { ok: true };
    }
  }

  const resolver = {
    resolvePermissions: jest.fn(),
    hasAnyScopedPermission: jest.fn(),
    recordPolicyDecision: jest.fn(),
  };
  let app: INestApplication;
  let port: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [Routes],
      providers: [
        { provide: PermissionsResolverService, useValue: resolver },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(
      userMiddleware(() => ({
        sub: 'user-1',
        principalType: 'user',
        tenantId: 'kgf-studio',
        roles: ['viewer'],
        permissions: [],
        raw: {},
      })),
    );
    await app.listen(0);
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    resolver.resolvePermissions.mockResolvedValue([]);
    // The caller holds the permission only through a scope-limited binding, which is the fallback
    // `isScopeAwareRoute(path)` gates. `/api/live/cameras` is on that list.
    resolver.hasAnyScopedPermission.mockResolvedValue(true);
    resolver.recordPolicyDecision.mockResolvedValue(undefined);
  });

  it('admits a scoped binding on the ordinary origin-form request line', async () => {
    const { status } = await rawRequest(port, 'GET /api/live/cameras HTTP/1.1');

    expect(status).toContain('200');
  });

  it('admits the same scoped binding on an absolute-form request line', async () => {
    const { status } = await rawRequest(
      port,
      `GET http://${HOST}:${port}/api/live/cameras HTTP/1.1`,
    );

    // Before the fix this was **403**. `isScopeAwareRoute` classified on `req.url`, missed, and
    // the scoped-binding fallback never ran. This site over-refused rather than leaking, so the
    // change can only ever admit requests that were previously denied.
    expect(status).toContain('200');
    expect(resolver.hasAnyScopedPermission).toHaveBeenCalledTimes(1);
  });

  it('records the routed path, and the absolute request line in a separate field', async () => {
    await rawRequest(
      port,
      `GET http://${HOST}:${port}/api/live/cameras HTTP/1.1`,
    );

    const record = resolver.recordPolicyDecision.mock.calls[0]?.[0];
    // The field that means "which route was accessed" holds the route, not the caller's string.
    // Before the fix it held `http://127.0.0.1:PORT/api/live/cameras`, which is exactly the
    // operator-access trail pack-02 WI-4 depends on being truthful.
    expect(record.context.path).toBe('/api/live/cameras');
    // The caller's string is not discarded — an absolute-form request line to this gateway is
    // itself the finding — but it is kept somewhere that cannot be mistaken for the route.
    expect(record.context.requestTarget).toBe(
      `http://${HOST}:${port}/api/live/cameras`,
    );
  });

  it('leaves requestTarget undefined on an ordinary request', async () => {
    await rawRequest(port, 'GET /api/live/cameras HTTP/1.1');

    const record = resolver.recordPolicyDecision.mock.calls[0]?.[0];
    expect(record.context.path).toBe('/api/live/cameras');
    expect(record.context.requestTarget).toBeUndefined();
  });
});

describe('OidcGuard browser-BFF enforcement under an absolute-form request line', () => {
  // The one site in OidcGuard that failed OPEN. Every other classifier there over-refused under
  // absolute-form (a public path, an internal bypass, a device/service-client mTLS path or the
  // dashboard ticket path stopped being recognised and fell through to bearer verification), but
  // `isBrowserBffViolation` short-circuits on `!path.startsWith('/api/')`, so an absolute-form
  // request line switched the BFF-only rule off entirely.
  @Controller()
  class Routes {
    @Get('/api/dashboard/snapshot')
    snapshot() {
      return { ok: true };
    }
  }

  const BROWSER_HEADERS = [
    'Sec-Fetch-Mode: cors',
    'Sec-Fetch-Site: same-origin',
    'User-Agent: Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120',
  ];
  const original = {
    bff: process.env.BFF_ENFORCE_BROWSER_ONLY,
    ws: process.env.WS_TICKET_SECRET,
    deviceMtls: process.env.DEVICE_MTLS_ENFORCE,
  };
  let app: INestApplication;
  let port: number;

  beforeAll(async () => {
    delete process.env.BFF_ENFORCE_BROWSER_ONLY; // default is "enforce"
    delete process.env.DEVICE_MTLS_ENFORCE;
    process.env.WS_TICKET_SECRET = 'absolute-form-test-secret';
    // Dynamic, because `ws/ws-ticket-store` reads WS_TICKET_SECRET at module load and throws
    // without it, and a static import would be hoisted above the assignment above.
    const { OidcGuard } = await import('./oidc.guard');
    const guard = new OidcGuard(
      { isRevoked: jest.fn().mockResolvedValue(false) } as never,
      { recordAuditEvent: jest.fn().mockResolvedValue(undefined) } as never,
      { verifyAssertion: jest.fn() } as never,
    );

    const moduleRef = await Test.createTestingModule({
      controllers: [Routes],
      providers: [{ provide: APP_GUARD, useValue: guard }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0);
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app.close();
    for (const [key, value] of [
      ['BFF_ENFORCE_BROWSER_ONLY', original.bff],
      ['WS_TICKET_SECRET', original.ws],
      ['DEVICE_MTLS_ENFORCE', original.deviceMtls],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('blocks a browser calling /api/* directly on the ordinary origin-form request line', async () => {
    const { status, body } = await rawRequest(
      port,
      'GET /api/dashboard/snapshot HTTP/1.1',
      BROWSER_HEADERS,
    );

    expect(status).toContain('403');
    expect(body).toContain('/web-api/');
  });

  it('blocks the same browser request sent with an absolute-form request line', async () => {
    const { status, body } = await rawRequest(
      port,
      `GET http://${HOST}:${port}/api/dashboard/snapshot HTTP/1.1`,
      BROWSER_HEADERS,
    );

    // Before the fix this was **401**, not 403 — the BFF rule was skipped outright and the request
    // fell through to bearer verification. 401 vs 403 is the discriminator: it says whether the
    // rule was evaluated at all. A browser holding a valid session token would have been served.
    expect(status).toContain('403');
    expect(body).toContain('/web-api/');
  });

  it('still lets a non-browser client through the BFF rule on the absolute form', async () => {
    const { status } = await rawRequest(
      port,
      `GET http://${HOST}:${port}/api/dashboard/snapshot HTTP/1.1`,
      ['User-Agent: veyviz-connector/1.0'],
    );

    // 401 for want of a token, NOT 403: the fix must not turn every proxy-form request into a
    // browser-BFF violation.
    expect(status).toContain('401');
  });
});

describe('MobileAvailabilityGuard under an absolute-form request line', () => {
  @Controller()
  @UseGuards(MobileAvailabilityGuard)
  class Routes {
    @Post('/api/mobile/v1/devices')
    register() {
      return { ok: true };
    }
  }

  const original = {
    api: process.env.MOBILE_API_V1_ENABLED,
    tenants: process.env.MOBILE_API_V1_ALLOWED_TENANTS,
    push: process.env.MOBILE_PUSH_ENABLED,
  };
  let app: INestApplication;
  let port: number;

  beforeAll(async () => {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'kgf-studio';
    delete process.env.MOBILE_PUSH_ENABLED;
    const moduleRef = await Test.createTestingModule({
      controllers: [Routes],
      providers: [MobileAvailabilityGuard],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(userMiddleware(() => ({ tenantId: 'kgf-studio' })));
    await app.listen(0);
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app.close();
    process.env.MOBILE_API_V1_ENABLED = original.api;
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = original.tenants;
    if (original.push === undefined) delete process.env.MOBILE_PUSH_ENABLED;
    else process.env.MOBILE_PUSH_ENABLED = original.push;
  });

  it('hides a switched-off capability on the ordinary origin-form request line', async () => {
    const { status } = await rawRequest(
      port,
      'POST /api/mobile/v1/devices HTTP/1.1',
      ['Content-Length: 0'],
    );

    expect(status).toContain('404');
  });

  it('hides the same capability on an absolute-form request line', async () => {
    const { status } = await rawRequest(
      port,
      `POST http://${HOST}:${port}/api/mobile/v1/devices HTTP/1.1`,
      ['Content-Length: 0'],
    );

    // Before the fix this returned **200**: the CAPABILITY_FLAGS matcher ran against
    // `http://127.0.0.1:PORT/api/mobile/v1/devices`, found no match, and served push registration
    // with MOBILE_PUSH_ENABLED unset.
    expect(status).toContain('404');
  });

  it('still serves the capability once its flag is on, through the absolute form', async () => {
    process.env.MOBILE_PUSH_ENABLED = 'true';
    try {
      const { status } = await rawRequest(
        port,
        `POST http://${HOST}:${port}/api/mobile/v1/devices HTTP/1.1`,
        ['Content-Length: 0'],
      );

      // The fix must not turn a legitimate proxy-form request into a refusal.
      expect(status).toContain('201');
    } finally {
      delete process.env.MOBILE_PUSH_ENABLED;
    }
  });
});

beforeEach(() => {
  jest.spyOn(tenantCapabilityAccess, 'current').mockImplementation(async (realm) => ({
    realm,
    moduleRevision: 1,
    capabilities: CAPABILITY_PACK_CATALOG.map((pack) => pack.id),
  }));
});
afterEach(() => {
  jest.restoreAllMocks();
});
