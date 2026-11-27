/// <reference path="../../../alerts/src/nodemailer.d.ts" />
import { CAPABILITY_PACK_CATALOG } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { tenantCapabilityAccess } from './tenant-capability-access';
import { SupervisionConfigurationController } from '../api/topology/supervision-configuration.controller';
import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionsGuard } from './permissions.guard';
import { OperationsLedgerController } from '../api/operations-ledger/operations-ledger.controller';
import { PermissionsResolverService } from './permissions-resolver.service';
import type { RequestUser } from './types';
import { Readable } from 'node:stream';
import { defer } from 'rxjs';
import { AlertsService } from '../api/alerts/alerts.service';
import { MediaService } from '../api/media/media.service';
import { AppService as AlertsOwner } from '../../../alerts/src/app.service';
import { AlertsDomainService } from '../../../alerts/src/domains/alerts/alerts.service';
import { IamService } from '../../../iam/src/domain/iam.service';
import { RecordingsService as RecordingsOwner } from '../../../recordings/src/services/recordings.service';
import { TopologyReferenceValidationService } from '../../../topology/src/services/topology-reference-validation.service';
import { LiveSdTranscodeLeaseService } from '../api/live/live-sd-transcode-lease.service';

jest.mock('../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({ send: jest.fn() })),
}));

function createHttpContext(req: {
  user?: RequestUser;
  path?: string;
  url?: string;
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
  ip?: string;
  method?: string;
}): ExecutionContext {
  // Express always populates `req.path` (`parseurl(req).pathname`), so a fixture carrying only
  // `url` is a shape the wire never produces. Derived here, once, and in place because the guard
  // writes back to the request.
  if (typeof req.path !== 'string') {
    req.path = new URL(req.url ?? '/', 'http://localhost').pathname;
  }
  return {
    getClass: () => PermissionsGuard,
    getHandler: () => PermissionsGuard,
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
}

function baseUser(input?: Partial<RequestUser>): RequestUser {
  return {
    sub: input?.sub ?? 'user-sub',
    principalType: input?.principalType ?? 'user',
    tenantId: input?.tenantId ?? 'demo',
    roles: input?.roles ?? ['viewer'],
    permissions: input?.permissions ?? [],
    principalIds: input?.principalIds,
    email: input?.email,
    sid: input?.sid,
    jti: input?.jti,
    raw: input?.raw ?? {},
  };
}

describe('PermissionsGuard', () => {
  const originalAdminBypass = process.env.IAM_ADMIN_PERMISSION_BYPASS;
  const originalAdminIamBootstrap = process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP;
  const originalTrustedProxyCidrs = process.env.API_TRUSTED_PROXY_CIDRS;

  afterEach(() => {
    process.env.IAM_ADMIN_PERMISSION_BYPASS = originalAdminBypass;
    process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP = originalAdminIamBootstrap;
    process.env.API_TRUSTED_PROXY_CIDRS = originalTrustedProxyCidrs;
  });

  function createGuard(required: string[], resolvedPermissions: string[] = []) {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(required),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue(resolvedPermissions),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;

    return {
      guard: new PermissionsGuard(reflector, resolver),
      resolver,
    };
  }

  it.each([true, false])('requires authoritative floor-derived zone permission without scoped fallback (grant=%s)', async (grant) => {
    const { guard, resolver } = createGuard(['topology.zones.write']);
    jest.mocked(resolver.resolvePermissions).mockImplementation(async (_tenant, _type, _id, context) =>
      grant && context?.zoneCreation?.floorId === 'floor-a' ? ['topology.zones.write'] : []);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    const request = { user: baseUser({ roles: ['admin'] }), method: 'POST', url: '/api/zones',
      body: { floorId: ' floor-a ', name: 'Zone', bounds: {}, zoneCreation: { floorId: 'forged-floor' } }, ip: '127.0.0.1' };
    if (grant) await expect(guard.canActivate(createHttpContext(request))).resolves.toBe(true);
    else await expect(guard.canActivate(createHttpContext(request))).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.resolvePermissions).toHaveBeenCalledWith('demo', 'user', 'user-sub',
      { zoneCreation: { floorId: 'floor-a' }, sourceIp: '127.0.0.1' }, expect.any(String));
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it.each([
    { body: {} },
    { body: { floorId: 'floor-a', siteId: 'site-a' } },
    { body: { floorId: 'floor-a', source: { cameraId: 'camera-a' } } },
    { body: { floorId: 'floor-a', context: { zoneId: 'zone-a' } } },
    { body: { floorId: 'floor-a' }, query: { floorId: 'floor-b' } },
    { body: { floorId: 'floor-a' }, query: { siteId: 'site-a' } },
  ])('rejects missing or competing zone parent selectors before IAM: %j', async (selectors) => {
    const { guard, resolver } = createGuard(['topology.zones.write'], ['topology.zones.write']);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method: 'POST', url: '/api/zones', ...selectors })))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.resolvePermissions).not.toHaveBeenCalled();
  });

  it.each([
    ['POST', '/api/forensics/searches/search-a/cancel', 'forensics.searches.execute'],
    ['POST', '/api/forensics/searches/search-a/retry', 'forensics.searches.execute'],
    ['DELETE', '/api/recordings/recording-a', 'recording.files.delete'],
    ['POST', '/api/recordings/recording-a/exports', 'recording.signed_urls.export'],
    ['GET', '/api/recordings/exports/job-a', 'recording.signed_urls.export'],
    ['HEAD', '/api/recordings/exports/job-a/content', 'recording.signed_urls.export'],
    ['POST', '/api/recordings/historical/capability', 'recording.files.read'],
    ['POST', '/api/recordings/historical/sessions', 'recording.files.read'],
    ['POST', '/api/recordings/historical/control', 'recording.files.read'],
    ['PUT', '/api/recordings/cameras/camera-a/retention', 'recording.retention.configure'],
    ['GET', '/api/media/lpr/visits/visit-a/snapshot', 'analytics.lnpr.read'],
    ['GET', '/api/reports/history', 'report.summary.read'],
    ['GET', '/api/reports/report-a/artifact', 'report.summary.read'],
    ['POST', '/api/reports/report-a/artifact/refresh', 'report.summary.read'],
  ])('admits only current relevant scoped grants for opaque owner route %s %s and ignores forged selectors', async (method, route, permission) => {
    const { guard, resolver } = createGuard([permission]);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    for (const suffix of ['', '/']) {
      const request = { user: baseUser(), method, url: route + suffix, ip: '127.0.0.1',
        params: { id: 'opaque-id', siteId: 'forged' }, query: { site: 'site-a', siteId: 'forged', zoneId: 'forged', cameraId: 'forged' },
        body: { siteId: 'forged', zoneId: 'forged', cameraId: 'forged', source: { siteId: 'forged', cameraId: 'forged' } } };
      await expect(guard.canActivate(createHttpContext(request))).resolves.toBe(true);
      expect(resolver.resolvePermissions).toHaveBeenLastCalledWith('demo', 'user', 'user-sub', { sourceIp: '127.0.0.1' }, expect.any(String));
      expect(resolver.hasAnyScopedPermission).toHaveBeenLastCalledWith('demo', 'user', 'user-sub', [permission], '127.0.0.1', expect.any(String));
    }
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(false);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method, url: route }))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([
    ['POST', '/api/forensics/searches/search-a/cancel/extra'],
    ['POST', '/api/forensics/searches/search-a/retry/extra'],
    ['DELETE', '/api/recordings/recording-a/extra'],
    ['DELETE', '/api/recordings'],
    ['POST', '/api/recordings/recording-a'],
    ['GET', '/api/media/lpr/visits/visit-a/snapshot/extra'],
    ['POST', '/api/media/lpr/visits/visit-a/snapshot'],
    ['GET', '/api/reports/history/extra'],
    ['GET', '/api/reports/report-a/artifact/extra'],
    ['POST', '/api/reports/report-a/artifact'],
    ['POST', '/api/reports/report-a/artifact/refresh/extra'],
    ['POST', '/api/reports/report-a/deliveries/retry'],
    ['GET', '/api/reports/recipients'],
  ])('keeps malformed and tenant-wide routes outside new scoped admission: %s %s', async (method, url) => {
    const { guard, resolver } = createGuard(['report.summary.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method, url }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it.each([true, false])('resolves the owner target and parent graph for camera registration (grant=%s)', async (parentGrant) => {
    process.env.IAM_ADMIN_PERMISSION_BYPASS = 'false';
    const { guard, resolver } = createGuard(['camera.registry.write']);
    jest.mocked(resolver.resolvePermissions).mockImplementation(async (_tenant, _type, _id, scope) =>
      parentGrant && scope?.siteId === 'site-b' && scope?.cameraId === 'agent-b-new-camera' && scope?.cameraRegistration?.agentId === 'agent-b' ? ['camera.registry.write'] : [],
    );
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    const request = {
      user: baseUser({ roles: ['admin'] }), method: 'POST',
      url: '/api/cameras/register?siteId=site-a&cameraId=existing-camera',
      query: { siteId: 'site-a', cameraId: 'existing-camera' },
      body: { siteId: 'site-b', agentId: 'agent-b', cameraId: 'new-camera', source: { siteId: 'site-a' } },
    };
    if (parentGrant) await expect(guard.canActivate(createHttpContext(request))).resolves.toBe(true);
    else await expect(guard.canActivate(createHttpContext(request))).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.resolvePermissions).toHaveBeenCalledWith('demo', 'user', 'user-sub', expect.objectContaining({ siteId: 'site-b', cameraId: 'agent-b-new-camera', cameraRegistration: { agentId: 'agent-b' } }), expect.any(String));
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('rejects PUT site-b?siteId=site-a for a principal whose site-write binding is limited to site-a', async () => {
    process.env.IAM_ADMIN_PERMISSION_BYPASS = 'false';
    const { guard, resolver } = createGuard(['topology.sites.write']);
    jest
      .mocked(resolver.resolvePermissions)
      .mockImplementation(async (_tenant, _type, _id, scope) =>
        scope?.siteId === 'site-a' ? ['topology.sites.write'] : [],
      );
    const request = {
      user: baseUser({ roles: ['admin'] }),
      method: 'PUT',
      url: '/api/sites/site-b?siteId=site-a',
      params: { id: 'site-b' },
      query: { siteId: 'site-a' },
      body: { name: 'Site B', reportingTime: {} },
    };
    await expect(guard.canActivate(createHttpContext(request))).rejects.toThrow(
      'site scope mismatch',
    );
    expect(resolver.resolvePermissions).not.toHaveBeenCalled();
    await expect(
      guard.canActivate(createHttpContext({ ...request, query: {} })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.resolvePermissions).toHaveBeenLastCalledWith(
      'demo',
      'user',
      'user-sub',
      expect.objectContaining({ siteId: 'site-b' }),
      expect.any(String),
    );
    await expect(
      guard.canActivate(
        createHttpContext({
          ...request,
          params: { id: 'site-a' },
          path: '/api/sites/site-a',
        }),
      ),
    ).resolves.toBe(true);
  });

  it.each([
    { query: { id: 'site-a' } },
    { query: { siteId: ['site-b', 'site-a'] } },
    { body: { id: 'site-a' } },
    { body: { siteId: 'site-a' } },
    { body: { source: { siteId: 'site-a' } } },
  ])(
    'rejects conflicting alternate selectors before even an admin bypass: %j',
    async (selector) => {
      process.env.IAM_ADMIN_PERMISSION_BYPASS = 'true';
      const { guard, resolver } = createGuard(['topology.sites.write']);
      await expect(
        guard.canActivate(
          createHttpContext({
            user: baseUser({ roles: ['admin'] }),
            method: 'PUT',
            url: '/api/sites/site-b',
            params: { id: 'site-b' },
            ...selector,
          }),
        ),
      ).rejects.toThrow('site scope mismatch');
      expect(resolver.resolvePermissions).not.toHaveBeenCalled();
    },
  );

  it('also rejects selector substitution on case-insensitive and absolute-form site requests', async () => {
    const { guard, resolver } = createGuard(['topology.sites.write']);
    await expect(
      guard.canActivate(
        createHttpContext({
          user: baseUser(),
          method: 'PUT',
          path: '/API/Sites/site-b/',
          url: 'http://example.test/API/Sites/site-b/?siteId=site-a',
          params: { id: 'site-b' },
          query: { siteId: 'site-a' },
        }),
      ),
    ).rejects.toThrow('site scope mismatch');
    expect(resolver.resolvePermissions).not.toHaveBeenCalled();
  });

  it('authorizes POST against its body id and does not accept a query replacement', async () => {
    const { guard, resolver } = createGuard(
      ['topology.sites.write'],
      ['topology.sites.write'],
    );
    const request = {
      user: baseUser(),
      method: 'POST',
      url: '/api/sites',
      body: { id: 'site-b', siteUpsert: false },
    };
    await expect(guard.canActivate(createHttpContext(request))).resolves.toBe(
      true,
    );
    expect(resolver.resolvePermissions).toHaveBeenCalledWith(
      'demo',
      'user',
      'user-sub',
      expect.objectContaining({ siteId: 'site-b', siteUpsert: true }),
      expect.any(String),
    );
    await expect(
      guard.canActivate(
        createHttpContext({ ...request, query: { siteId: 'site-a' } }),
      ),
    ).rejects.toThrow('site scope mismatch');
  });

  it('does not copy a caller-supplied site upsert intent into non-creation routes', async () => {
    const { guard, resolver } = createGuard(['topology.sites.write'], ['topology.sites.write']);
    for (const method of ['GET', 'PUT', 'DELETE']) {
      await expect(guard.canActivate(createHttpContext({ user: baseUser(), method, url: '/api/sites/site-a', params: { id: 'site-a' }, body: { id: 'site-a', siteUpsert: true } }))).resolves.toBe(true);
      expect(jest.mocked(resolver.resolvePermissions).mock.calls.at(-1)?.[3]).toEqual(expect.not.objectContaining({ siteUpsert: true }));
    }
  });

  it.each([
    [
      'run body',
      'POST',
      '/api/reports/run',
      'report.jobs.execute',
      { body: { site: 'site-b' } },
    ],
    [
      'summary body',
      'POST',
      '/api/reports/summary',
      'report.summary.read',
      { body: { site: 'site-b' } },
    ],
    [
      'upload body',
      'POST',
      '/api/reports/upload',
      'report.uploads.write',
      { body: { site: 'site-b' } },
    ],
    [
      'template-data POST body',
      'POST',
      '/api/reports/template-data',
      'report.template_data.read',
      { body: { site: 'site-b' } },
    ],
    [
      'template-data GET query',
      'GET',
      '/api/reports/template-data',
      'report.template_data.read',
      { query: { site: 'site-b' } },
    ],
    [
      'template-html POST body',
      'POST',
      '/api/reports/template-html',
      'report.template_data.read',
      { body: { site: 'site-b' } },
    ],
    [
      'template-html GET query',
      'GET',
      '/api/reports/template-html',
      'report.template_data.read',
      { query: { site: 'site-b' } },
    ],
  ])(
    'does not let a site-A Reports grant read site B through %s',
    async (_label, method, path, permission, selectors) => {
      const { guard, resolver } = createGuard([permission]);
      jest
        .mocked(resolver.resolvePermissions)
        .mockImplementation(async (_tenant, _type, _id, scope) =>
          scope?.siteId === 'site-a' ? [permission] : [],
        );

      await expect(
        guard.canActivate(
          createHttpContext({
            user: baseUser(),
            method,
            url: path,
            ...selectors,
          }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(resolver.resolvePermissions).toHaveBeenCalledWith(
        'demo',
        'user',
        'user-sub',
        expect.objectContaining({ siteId: 'site-b' }),
        expect.any(String),
      );
    },
  );

  it('rejects conflicting Reports site selectors before permission resolution', async () => {
    const conflicts = [
      {
        method: 'POST',
        url: '/api/reports/run',
        body: { site: 'site-a', siteId: 'site-b' },
      },
      {
        method: 'POST',
        url: '/api/reports/template-data',
        body: { site: 'site-a', siteId: 'site-b' },
      },
      {
        method: 'GET',
        url: '/api/reports/template-html',
        query: { site: 'site-a', siteId: 'site-b' },
      },
    ];

    for (const conflict of conflicts) {
      const { guard, resolver } = createGuard(['report.template_data.read']);
      await expect(
        guard.canActivate(createHttpContext({ user: baseUser(), ...conflict })),
      ).rejects.toThrow('report site scope mismatch');
      expect(resolver.resolvePermissions).not.toHaveBeenCalled();
    }
  });

  it.each([
    {
      label: 'POST template-data siteId with empty body',
      method: 'POST',
      url: '/api/reports/template-data?siteId=site-a',
      query: { siteId: 'site-a' },
      body: {},
      permission: 'report.template_data.read',
    },
    {
      label: 'GET template-data with omitted query.site and body.site',
      method: 'GET',
      url: '/api/reports/template-data',
      query: {},
      body: { site: 'site-a' },
      permission: 'report.template_data.read',
    },
    {
      label: 'run with omitted body.site and a competing siteId',
      method: 'POST',
      url: '/api/reports/run',
      body: { siteId: 'site-a' },
      permission: 'report.jobs.execute',
    },
  ])(
    'does not let a site grant supply an omitted Reports canonical selector: $label',
    async ({ method, url, query, body, permission }) => {
      const { guard, resolver } = createGuard([permission]);
      jest
        .mocked(resolver.resolvePermissions)
        .mockImplementation(async (_tenant, _type, _id, scope) =>
          scope?.siteId === 'site-a' ? [permission] : [],
        );

      await expect(
        guard.canActivate(
          createHttpContext({ user: baseUser(), method, url, query, body }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(resolver.resolvePermissions).toHaveBeenCalledWith(
        'demo',
        'user',
        'user-sub',
        undefined,
        expect.any(String),
      );
    },
  );

  it.each([
    {
      method: 'POST',
      url: '/api/reports/template-data',
      body: { site: 'all', siteId: 'site-a' },
      permission: 'report.template_data.read',
    },
    {
      method: 'GET',
      url: '/api/reports/template-html',
      query: { site: 'all', siteId: 'site-a' },
      permission: 'report.template_data.read',
    },
    {
      method: 'POST',
      url: '/api/reports/run',
      body: { siteId: 'site-a', site: 'all' },
      permission: 'report.jobs.execute',
    },
  ])(
    'keeps an explicit all-sites Reports request tenant-wide despite siteId: %j',
    async ({ permission, ...request }) => {
      const { guard, resolver } = createGuard([permission], [permission]);
      await expect(
        guard.canActivate(createHttpContext({ user: baseUser(), ...request })),
      ).resolves.toBe(true);
      expect(resolver.resolvePermissions).toHaveBeenCalledWith(
        'demo',
        'user',
        'user-sub',
        undefined,
        expect.any(String),
      );
    },
  );

  it.each([
    [
      'recipients GET',
      'GET',
      '/api/reports/recipients?siteId=site-a',
      'report.recipients.read',
    ],
    [
      'recipients PUT',
      'PUT',
      '/api/reports/recipients?siteId=site-a',
      'report.recipients.configure',
    ],
    [
      'delivery retry',
      'POST',
      '/api/reports/report-1/deliveries/retry?siteId=site-a',
      'report.jobs.execute',
    ],
    [
      'delivery list',
      'GET',
      '/api/reports/report-1/deliveries?siteId=site-a',
      'report.summary.read',
    ],
  ])(
    'does not allow caller selectors to authorize tenant-wide report %s',
    async (_label, method, url, permission) => {
      const { guard, resolver } = createGuard([permission]);
      jest
        .mocked(resolver.resolvePermissions)
        .mockImplementation(async (_tenant, _type, _id, scope) =>
          scope?.siteId === 'site-a' ? [permission] : [],
        );
      await expect(
        guard.canActivate(
          createHttpContext({
            user: baseUser(),
            method,
            url,
            query: { siteId: 'site-a' },
          }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(resolver.resolvePermissions).toHaveBeenCalledWith(
        'demo',
        'user',
        'user-sub',
        undefined,
        expect.any(String),
      );
    },
  );

  it.each([
    ['list', 'GET', '/api/watchlist', 'watchlist.people.read'],
    ['read', 'GET', '/api/watchlist/person-1', 'watchlist.people.read'],
    ['manage', 'PATCH', '/api/watchlist/person-1', 'watchlist.people.write'],
    [
      'alert policy',
      'PUT',
      '/api/watchlist/alert-policy',
      'watchlist.alerting.configure',
    ],
    ['sync snapshot', 'GET', '/api/watchlist/snapshot', 'watchlist.sync.read'],
  ])(
    'does not let a site-scoped grant authorize tenant-wide Watchlist %s',
    async (_label, method, path, permission) => {
      const { guard, resolver } = createGuard([permission]);
      jest
        .mocked(resolver.resolvePermissions)
        .mockImplementation(async (_tenant, _type, _id, scope) =>
          scope?.siteId === 'site-a' ? [permission] : [],
        );

      await expect(
        guard.canActivate(
          createHttpContext({
            user: baseUser(),
            method,
            url: `${path}?siteId=site-a`,
            query: { siteId: 'site-a' },
          }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(resolver.resolvePermissions).toHaveBeenCalledWith(
        'demo',
        'user',
        'user-sub',
        undefined,
        expect.any(String),
      );
      expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
    },
  );

  it('keeps Watchlist tenant-wide when an unscoped grant is present and ignores site selectors', async () => {
    const { guard, resolver } = createGuard(
      ['watchlist.people.read'],
      ['watchlist.people.read'],
    );
    await expect(
      guard.canActivate(
        createHttpContext({
          user: baseUser(),
          method: 'GET',
          url: '/api/watchlist?siteId=site-a',
          query: { siteId: 'site-a' },
        }),
      ),
    ).resolves.toBe(true);
    expect(resolver.resolvePermissions).toHaveBeenCalledWith(
      'demo',
      'user',
      'user-sub',
      undefined,
      expect.any(String),
    );
  });

  it('resolves platform permissions in the operator realm, not the governance tenant', async () => {
    // Pins the deployment contract, and it is a contract other lanes have to build against:
    // resolution happens in the AUTHENTICATED realm. An operator signed into `veyviz-staging`
    // has `platform.tenants.view` looked up in IAM tenant `veyviz-staging` — so that is where the
    // binding must be seeded. `pack-02-operator-inventory.md` used to direct seeding into IAM
    // tenant `platform`; seeded there, this lookup returns nothing and the operator console is
    //403 for everyone despite passing the realm gate. See contract request l1-1.md section 1.
    //
    // This asserts the existing behaviour of PermissionsGuard. It does not change it: the
    // behaviour is correct, it is the seeding instruction that was wrong.
    const { guard, resolver } = createGuard(
      ['platform.tenants.view'],
      ['platform.tenants.view'],
    );
    const context = createHttpContext({
      user: baseUser({
        sub: 'operator-1',
        tenantId: 'veyviz-staging',
        roles: [],
        permissions: [],
      }),
      url: '/api/platform/tenants',
      method: 'GET',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(resolver.resolvePermissions).toHaveBeenCalledWith(
      'veyviz-staging',
      'user',
      'operator-1',
      undefined,
      expect.any(String), // generated requestId
    );
    // The governance tenant is never consulted for a human's bindings.
    for (const call of (resolver.resolvePermissions as jest.Mock).mock.calls) {
      expect(call[0]).not.toBe('platform');
    }
  });

  it('allows when no permission decorator exists on route', async () => {
    const { guard } = createGuard([]);
    const context = createHttpContext({
      user: baseUser(),
      url: '/api/alerts',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('throws unauthorized when request user is missing', async () => {
    const { guard } = createGuard(['alerts.alerts.read']);
    const context = createHttpContext({ url: '/api/alerts' });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('enforces permissions for admin on non-IAM routes by default', async () => {
    const { guard } = createGuard(['alerts.alerts.write']);
    const context = createHttpContext({
      user: baseUser({ roles: ['admin'], permissions: [] }),
      url: '/api/alerts',
    });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('blocks admin IAM bootstrap path without bound permissions by default', async () => {
    const { guard } = createGuard(['iam.roles.read']);
    const context = createHttpContext({
      user: baseUser({ roles: ['admin'], permissions: [] }),
      url: '/api/iam/roles',
    });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('allows admin IAM bootstrap path when explicit toggle is enabled', async () => {
    process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP = 'true';
    const { guard } = createGuard(['iam.roles.read'], ['alerts.alerts.read']);
    const context = createHttpContext({
      user: baseUser({ roles: ['admin'], permissions: [] }),
      url: '/api/iam/roles',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('blocks admin IAM bootstrap path when bootstrap toggle is disabled', async () => {
    process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP = 'false';
    const { guard } = createGuard(['iam.roles.read']);
    const context = createHttpContext({
      user: baseUser({ roles: ['admin'], permissions: [] }),
      url: '/api/iam/roles',
    });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('allows legacy admin bypass only when explicit env toggle is enabled', async () => {
    process.env.IAM_ADMIN_PERMISSION_BYPASS = 'true';
    const { guard } = createGuard(['alerts.alerts.write']);
    const context = createHttpContext({
      user: baseUser({ roles: ['admin'], permissions: [] }),
      url: '/api/alerts',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('allows when resolved permissions include required permission', async () => {
    const { guard } = createGuard(
      ['alerts.alerts.read'],
      ['alerts.alerts.read'],
    );
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url: '/api/alerts',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('resolves permissions using client principal type when request identity is a client', async () => {
    const { guard, resolver } = createGuard(
      ['alerts.alerts.read'],
      ['alerts.alerts.read'],
    );
    const context = createHttpContext({
      user: baseUser({
        sub: 'service-account-ai-service',
        principalType: 'client',
        principalIds: ['service-account-ai-service', 'ai-service'],
      }),
      url: '/api/alerts',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect((resolver.resolvePermissions as jest.Mock).mock.calls[0][1]).toBe(
      'client',
    );
  });

  it('allows scope-filtered list routes when principal has required permission in any scope', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['camera.streams.read']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url: '/api/live/cameras',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it.each([
    { scope: 'site', scopeId: 'site-a', query: { siteId: 'site-a' }, allowed: true },
    { scope: 'camera', scopeId: 'camera-a', query: { cameraId: 'camera-a' }, allowed: true },
    { scope: 'zone', scopeId: 'zone-a', query: { zoneId: 'zone-a' }, allowed: true },
    { scope: 'site', scopeId: 'site-a', query: { siteId: 'site-b' }, allowed: false },
    { scope: 'camera', scopeId: 'camera-a', query: { cameraId: 'camera-b' }, allowed: false },
    { scope: 'zone', scopeId: 'zone-a', query: { zoneId: 'zone-b' }, allowed: false },
    { scope: 'site', scopeId: 'site-a', query: { siteId: 'site-a', zoneId: 'zone-a', cameraId: 'camera-a' }, constraints: { scope: { siteIds: ['site-a'], zoneIds: ['zone-a'], cameraIds: ['camera-a'] } }, allowed: true },
    { scope: 'site', scopeId: 'site-a', query: { siteId: 'site-a', zoneId: 'zone-b', cameraId: 'camera-a' }, constraints: { scope: { siteIds: ['site-a'], zoneIds: ['zone-a'], cameraIds: ['camera-a'] } }, allowed: false },
    { scope: 'site', scopeId: 'site-a', query: { siteId: 'site-a', zoneId: 'zone-a', cameraId: 'camera-b' }, constraints: { scope: { siteIds: ['site-a'], zoneIds: ['zone-a'], cameraIds: ['camera-a'] } }, allowed: false },
  ])('uses native IAM exact $scope scope and constraints for %j', async ({ scope, scopeId, query, constraints, allowed }) => {
    // Native IAM logic with an explicitly in-memory model boundary; no retained fixture grants.
    const model = (rows: Array<Record<string, unknown>>) => ({ find: (filter: Record<string, unknown>) => {
      const matches = (row: Record<string, unknown>, selectors: Record<string, unknown>): boolean => Object.entries(selectors).every(([key, value]) => key === '$or' ? (value as Array<Record<string, unknown>>).some(item => matches(row, item)) : row[key] === value);
      const data = rows.filter(row => matches(row, filter));
      return { limit: (limit: number) => ({ lean: () => ({ exec: async () => data.slice(0, limit) }) }) };
    } });
    const topology = new TopologyReferenceValidationService(
      model([{ tenantId: 'demo', id: 'floor-a', siteId: 'site-a' }]) as never,
      model([{ tenantId: 'demo', id: 'camera-a', cameraId: 'camera-alias-a', siteId: 'site-a', zoneId: 'zone-a', agentId: 'floor-a' }]) as never,
      model([{ tenantId: 'demo', id: 'site-a' }]) as never,
      model([{ tenantId: 'demo', id: 'zone-a', floorId: 'floor-a' }]) as never,
    );
    const permission = 'analytics.infrastructure.read', iam = Object.assign(Object.create(IamService.prototype), {
      bindingModel: { find: () => ({ lean: () => ({ exec: async () => [{ roleId: 'scope-test-role', scope, scopeId, constraints }] }) }) },
      rolePermissionModel: { find: () => ({ lean: () => ({ exec: async () => [{ roleId: 'scope-test-role', permissionId: permission }] }) }) },
      topologyReferences: { resolveContext: async (tenant: string, type: 'user' | 'client' | 'device', context: { siteId?: string; zoneId?: string; cameraId?: string; sourceIp?: string }) => {
        const reference = await topology.resolvePermissionContext(tenant, context, type);
        if (!reference.data) return [];
        const { siteId, zoneId, cameraIds } = reference.data;
        return (cameraIds.length ? cameraIds : [undefined]).map(cameraId => ({ siteId, zoneId, cameraId, sourceIp: context.sourceIp }));
      } },
    }) as IamService;
    const { guard, resolver } = createGuard([permission]);
    jest.mocked(resolver.resolvePermissions).mockImplementation(async (tenant, type, id, context) => (await iam.resolvePrincipalPermissions(tenant, id, type, context)).data);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    const admission = guard.canActivate(createHttpContext({ user: baseUser(), method: 'GET', url: '/api/analytics/infrastructure', query }));
    if (allowed) await expect(admission).resolves.toBe(true);
    else await expect(admission).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', '/api/analytics/infrastructure', { siteId: 'other-site' }],
    ['GET', '/api/analytics/queue-breaches', { siteId: 'foreign-site' }],
    ['GET', '/api/cameras', { siteId: 'other-site' }],
    ['GET', '/api/zones', { zoneId: 'other-zone' }],
    ['GET', '/api/live/stream-access', { cameraId: 'other-camera' }],
    ['GET', '/api/dashboard/snapshot', { siteId: 'other-site' }],
    ['GET', '/api/forensics/searches', { siteId: 'other-site' }],
    ['POST', '/api/forensics/searches', { cameraId: 'other-camera' }],
    ['GET', '/api/operations-ledger/events', { siteId: 'other-site' }],
    ['PATCH', '/api/operations-ledger/event-a', { cameraId: 'other-camera' }],
    ['POST', '/api/live/hd-leases', { cameraId: 'other-camera' }],
    ['POST', '/api/live/ptz', { cameraId: 'other-camera' }],
  ])('rejects unresolved explicit sibling scope without any-scope fallback: %s %s', async (method, url, selector) => {
    const { guard, resolver } = createGuard(['camera.registry.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method, url, ...(method === 'GET' ? { query: selector } : { body: selector }) }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('keeps source-IP-only list context eligible for downstream filtering', async () => {
    const { guard, resolver } = createGuard(['camera.registry.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method: 'GET', url: '/api/cameras', ip: '127.0.0.1' }))).resolves.toBe(true);
    expect(resolver.hasAnyScopedPermission).toHaveBeenCalledWith('demo', 'user', 'user-sub', ['camera.registry.read'], '127.0.0.1', expect.any(String));
  });

  it.each([
    ['GET', '/api/lpr/lnpr-events', true],
    ['GET', '/api/lpr/lnpr-stats', true],
    ['GET', '/api/lpr/visit-sessions', true],
    ['GET', '/api/lpr/visit-summary', true],
    ['GET', '/api/lpr/visit-sessions/session-a', true],
    ['GET', '/api/lpr/visit-sessions/session-a/extra', false],
    ['GET', '/api/lpr/visit-sessions/', false],
    ['GET', '/api/lpr/vehicle-policies', false],
    ['GET', '/api/lpr/purposes', false],
    ['GET', '/api/lpr/settings', false],
    ['POST', '/api/lpr/visit-sessions/rebuild', false],
    ['POST', '/api/lpr/visit-sessions/session-a/visitor-log', true],
    ['POST', '/api/lpr/visit-sessions/session-a/authority-flag', true],
    ['POST', '/api/lpr/visit-sessions/session-a/decision', true],
    ['POST', '/api/lpr/recognitions', false],
    ['PUT', '/api/lpr/vehicle-policies/policy-a', false],
    ['DELETE', '/api/lpr/vehicle-policies/policy-a', false],
  ])('limits LPR scoped fallback to native camera-filtered visit routes: %s %s', async (method, url, allowed) => {
    const { guard, resolver } = createGuard(['analytics.lnpr.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    const admission = guard.canActivate(createHttpContext({ user: baseUser(), method, url }));
    if (allowed) { await expect(admission).resolves.toBe(true); expect(resolver.hasAnyScopedPermission).toHaveBeenCalled(); }
    else { await expect(admission).rejects.toBeInstanceOf(ForbiddenException); expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled(); }
  });

  it('admits scoped LPR visit writes only with the required action and no unresolved selector', async () => {
    for (const [suffix, permission] of [
      ['decision', 'lpr.visits.annotate'],
      ['visitor-log', 'lpr.visits.annotate'],
      ['authority-flag', 'lpr.authorities.notify'],
    ]) {
      const { guard, resolver } = createGuard([permission]);
      const request = { user: baseUser({ roles: ['admin'] }), method: 'POST', url: '/api/lpr/visit-sessions/session-a/' + suffix, ip: '127.0.0.1' };
      jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
      await expect(guard.canActivate(createHttpContext(request))).resolves.toBe(true);
      expect(resolver.hasAnyScopedPermission).toHaveBeenCalledWith('demo', 'user', 'user-sub', [permission], '127.0.0.1', expect.any(String));
      jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(false);
      await expect(guard.canActivate(createHttpContext(request))).rejects.toBeInstanceOf(ForbiddenException);
      for (const field of ['siteId', 'zoneId', 'cameraId']) {
        jest.mocked(resolver.hasAnyScopedPermission).mockClear().mockResolvedValue(true);
        await expect(guard.canActivate(createHttpContext({ ...request, body: { [field]: 'unassigned' } }))).rejects.toBeInstanceOf(ForbiddenException);
        expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
      }
    }
  });

  it.each(['siteId', 'zoneId', 'cameraId'])('does not widen LPR explicit %s filters through another scope', async (field) => {
    const { guard, resolver } = createGuard(['analytics.lnpr.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method: 'GET', url: '/api/lpr/visit-sessions', query: { [field]: 'unassigned' } }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it.each([
    { tenant: 'tenant-a', cameras: ['camera-a'], allowed: true },
    { tenant: 'tenant-a', cameras: [], allowed: false },
    { tenant: 'tenant-a', cameras: ['camera-b'], allowed: false },
    { tenant: 'tenant-b', cameras: ['camera-a'], allowed: false },
  ])('retains unscoped recording-ID admission and native owner denial: %j', async ({ tenant, cameras, allowed }) => {
    const { guard, resolver } = createGuard(['recording.files.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    const row = { id: 'recording-a', identityVersion: 1, tenantId: 'tenant-a', cameraId: 'camera-a', tStart: 1, tEnd: 2 };
    const owner = Object.assign(Object.create(RecordingsOwner.prototype), { recordingModel: { findOne: (filter: { tenantId: string }) => ({ lean: () => ({ exec: async () => filter.tenantId === row.tenantId ? row : null }) }) } }) as RecordingsOwner;
    const read = async () => { await guard.canActivate(createHttpContext({ user: baseUser({ tenantId: tenant }), method: 'GET', url: '/api/recordings/recording-a' })); return owner.getById('recording-a', tenant, cameras); };
    if (allowed) await expect(read()).resolves.toMatchObject({ id: 'recording-a', cameraId: 'camera-a' });
    else await expect(read()).rejects.toBeInstanceOf(NotFoundException);
    expect(resolver.hasAnyScopedPermission).toHaveBeenCalled();
  });

  it.each([
    ['GET', '/api/media/forensics/search-a/evidence', true],
    ['GET', '/api/media/forensics/search-a/evidence/extra', false],
    ['GET', '/api/media/alerts/alert-a/snapshot', false],
    ['POST', '/api/media/forensics/search-a/evidence', false],
  ])('limits scoped media admission to the Forensics evidence GET: %s %s', async (method, url, allowed) => {
    const { guard, resolver } = createGuard(['forensics.searches.read'], []);
    (resolver.hasAnyScopedPermission as jest.Mock).mockResolvedValue(true);
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }), method, url,
    });
    if (allowed) {
      await expect(guard.canActivate(context)).resolves.toBe(true);
    } else {
      await expect(guard.canActivate(context)).rejects.toThrow('insufficient permission');
      expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['GET', '/api/alerts/response-policies', 'alerts.response_policies.read'],
    ['GET', '/api/alerts/response-policies/policy-a', 'alerts.response_policies.read'],
    ['POST', '/api/alerts/response-policies/preview', 'alerts.response_policies.read'],
    ['POST', '/api/alerts/response-policies/read', 'alerts.response_policies.read'],
    ['POST', '/api/alerts/response-policies/catalog', 'alerts.response_policies.read'],
    ['POST', '/api/alerts/response-policies/cameras', 'alerts.response_policies.read'],
    ['POST', '/api/alerts/response-policies/producer-time/read', 'alerts.response_policies.configure'],
    ['PUT', '/api/alerts/response-policies/producer-time', 'alerts.response_policies.configure'],
    ['POST', '/api/alerts/response-policies', 'alerts.response_policies.configure'],
    ['PUT', '/api/alerts/response-policies/policy-a', 'alerts.response_policies.configure'],
    ['POST', '/api/alerts/response-policies/policy-a/withdraw', 'alerts.response_policies.configure'],
  ])('admits only current scoped response-policy permission for %s %s', async (method, url, permission) => {
    const { guard, resolver } = createGuard([permission]);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method, url }))).resolves.toBe(true);
    expect(resolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'demo', 'user', 'user-sub', [permission], undefined, expect.any(String),
    );
  });

  it.each([
    ['DELETE', '/api/alerts/response-policies/policy-a'],
    ['PATCH', '/api/alerts/response-policies/policy-a'],
    ['POST', '/api/alerts/response-policies/policy-a'],
    ['GET', '/api/alerts/response-policies/policy-a/extra'],
    ['POST', '/api/alerts/response-policies/policy-a/withdraw/extra'],
    ['GET', '/api/alerts/response-policies-extra'],
    ['POST', '/api/alerts/response-policies/producer-time/read/extra'],
  ])('refuses scoped admission for non-facade route %s %s', async (method, url) => {
    const { guard, resolver } = createGuard(['alerts.response_policies.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method, url }))).rejects.toThrow('insufficient permission');
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', '/api/alerts/response-policies', 'alerts.response_policies.read'],
    ['POST', '/api/alerts/response-policies/preview', 'alerts.response_policies.read'],
    ['POST', '/api/alerts/response-policies/read', 'alerts.response_policies.read'],
    ['POST', '/api/alerts/response-policies/catalog', 'alerts.response_policies.read'],
    ['POST', '/api/alerts/response-policies/cameras', 'alerts.response_policies.read'],
    ['PUT', '/api/alerts/response-policies/policy-a', 'alerts.response_policies.configure'],
    ['POST', '/api/alerts/response-policies/producer-time/read', 'alerts.response_policies.configure'],
    ['PUT', '/api/alerts/response-policies/producer-time', 'alerts.response_policies.configure'],
  ])('refuses absent scoped grant for %s %s', async (method, url, permission) => {
    const { guard, resolver } = createGuard([permission]);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method, url }))).rejects.toThrow('insufficient permission');
    expect(resolver.hasAnyScopedPermission).toHaveBeenCalled();
  });

  it('does not turn alerts read permission into response-policy scoped admission', async () => {
    const { guard, resolver } = createGuard(['alerts.alerts.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method: 'GET', url: '/api/alerts/response-policies' }))).rejects.toThrow('insufficient permission');
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', '/api/alerts/alert-a/deliveries', true],
    ['GET', '/api/alerts/incidents/incident-a/deliveries', true],
    ['GET', '/api/alerts/alert-a/deliveries/extra', false],
    ['GET', '/api/alerts/incidents/incident-a/deliveries/extra', false],
    ['GET', '/api/alerts/incidents/incident-a/deliveries/retry', false],
    ['GET', '/api/alerts/incidents//deliveries', false],
    ['GET', '/api/alerts/incidents/incident-a/other/deliveries', false],
    ['POST', '/api/alerts/alert-a/deliveries', false],
    ['POST', '/api/alerts/alert-a/deliveries/retry', false],
    ['POST', '/api/alerts/incidents/incident-a/deliveries', false],
    ['PATCH', '/api/alerts/incidents/incident-a/deliveries', false],
    ['DELETE', '/api/alerts/incidents/incident-a/deliveries', false],
  ])('limits scoped delivery-history admission to the owner-checked GET: %s %s', async (method, url, allowed) => {
    const { guard, resolver } = createGuard(['alerts.alerts.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    const admission = guard.canActivate(createHttpContext({ user: baseUser(), method, url }));
    if (allowed) {
      await expect(admission).resolves.toBe(true);
      expect(resolver.hasAnyScopedPermission).toHaveBeenCalled();
    } else {
      await expect(admission).rejects.toThrow('insufficient permission');
      expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
    }
  });

  it.each([
    '/api/alerts/alert-a/deliveries',
    '/api/alerts/incidents/incident-a/deliveries',
  ])('denies delivery history without a current scoped read grant: %s', async (url) => {
    const { guard, resolver } = createGuard(['alerts.alerts.read']);
    await expect(guard.canActivate(createHttpContext({
      user: baseUser({ tenantId: 'tenant-a' }), method: 'GET', url,
    }))).rejects.toThrow('insufficient permission');
    expect(resolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'tenant-a', 'user', 'user-sub', ['alerts.alerts.read'], undefined, expect.any(String),
    );
  });

  it.each([
    '/api/alerts/incidents/incident-a',
    '/api/media/alerts/alert-a/preview',
    '/api/media/alerts/alert-a/download',
    '/api/media/alerts/alert-a/clip',
  ].flatMap(url => [
    { url, scope: 'matching', cameras: ['camera-a'], tenant: 'tenant-a', permission: true },
    { url, scope: 'wrong-site', cameras: ['camera-b'], tenant: 'tenant-a', permission: true },
    { url, scope: 'foreign', cameras: ['camera-a'], tenant: 'tenant-b', permission: true },
    { url, scope: 'empty', cameras: [], tenant: 'tenant-a', permission: true },
    { url, scope: 'none', cameras: ['camera-a'], tenant: 'tenant-a', permission: false },
  ]))('keeps guard-to-native-owner camera checks for $url with $scope scope', async ({ url, scope, cameras, tenant, permission }) => {
    const keys = ['ALERTS_SERVICE_HOST', 'RECORDINGS_SERVICE_HOST', 'INTERNAL_SERVICE_TOKEN', 'GCS_ALERTS_BUCKET'];
    const before = keys.map(key => process.env[key]);
    Object.assign(process.env, { ALERTS_SERVICE_HOST: 'alerts-service', RECORDINGS_SERVICE_HOST: 'recordings-service', INTERNAL_SERVICE_TOKEN: 'guard-owner-test-token', GCS_ALERTS_BUCKET: 'alerts-bucket' });
    try {
      const { guard, resolver } = createGuard(['alerts.alerts.read']);
      jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(permission);
      const scopedResolver = { ...resolver, resolveAllowedCameraIds: jest.fn().mockResolvedValue(cameras) };
      const query = (value: unknown) => ({ lean: () => ({ exec: async () => value }) });
      const alert = { id: 'alert-a', tenantId: 'tenant-a', cameraId: 'camera-a', snapshotBucket: 'alerts-bucket', snapshotObjectKey: 'tenants/tenant-a/alerts/alert-a/snapshot.png', alertRecordingBucket: 'alerts-bucket', alertRecordingObjectKey: 'tenants/tenant-a/alerts/alert-a/clip.mp4' };
      const incident = { id: 'incident-a', tenantId: 'tenant-a', cameraId: 'camera-a', sourceEventIds: [] };
      const owner = Object.assign(Object.create(AlertsOwner.prototype), {
        alertModel: {
          findOne: (filter: { tenantId: string; id: string }) => query(filter.tenantId === alert.tenantId && filter.id === alert.id ? alert : null),
          find: () => ({ sort: () => query([]) }),
        },
        incidentModel: {
          findOne: (filter: { tenantId: string; id: string }) => query(filter.tenantId === incident.tenantId && filter.id === incident.id ? incident : null),
          aggregate: (pipeline: Array<{ $match?: { tenantId: string; id: string; cameraId: { $in: string[] } } }>) => {
            const match = pipeline[0].$match;
            expect(match).toEqual({ tenantId: tenant, id: 'incident-a', cameraId: { $in: cameras } });
            return { exec: async () => match && match.tenantId === incident.tenantId && match.id === incident.id && match.cameraId.$in.includes(incident.cameraId) ? [incident] : [] };
          },
          updateMany: () => ({ exec: async () => ({ modifiedCount: 0 }) }),
        },
      }) as AlertsOwner;
      const domain = Object.assign(Object.create(AlertsDomainService.prototype), { appService: owner }) as AlertsDomainService;
      const send = jest.fn((command: { cmd: string }, payload: never) => defer(() => command.cmd === 'alerts.incidents.detail' ? domain.incidentDetail(payload) : domain.mediaMetadata(payload)));
      const createReadStream = jest.fn().mockResolvedValue({ stream: Readable.from('owned-bytes'), statusCode: 200, contentType: 'image/png', contentLength: 11, headers: {} });
      const media = new MediaService({ createReadStream } as never, scopedResolver as unknown as PermissionsResolverService);
      const alerts = new AlertsService(scopedResolver as unknown as PermissionsResolverService, {} as never, {} as never);
      Object.assign(media, { alertsClient: { send } });
      Object.assign(alerts, { alertsClient: { send } });
      const user = baseUser({ tenantId: tenant }), run = async () => {
        await guard.canActivate(createHttpContext({ user, method: 'GET', url }));
        return url.includes('/incidents/') ? alerts.incidentDetail('incident-a', tenant, user) : media.streamAlertMedia({ alertId: 'alert-a', kind: url.split('/').at(-1) as 'preview' | 'download' | 'clip', tenantId: tenant, user });
      };
      if (scope === 'matching') {
        await expect(run()).resolves.toEqual(expect.objectContaining(url.includes('/incidents/') ? { id: 'incident-a', cameraId: 'camera-a' } : { statusCode: 200 }));
        expect(send).toHaveBeenCalledTimes(1);
        if (!url.includes('/incidents/')) expect(createReadStream).toHaveBeenCalledTimes(1);
      } else {
        await expect(run()).rejects.toBeInstanceOf(permission ? NotFoundException : ForbiddenException);
        expect(createReadStream).not.toHaveBeenCalled();
        expect(send).toHaveBeenCalledTimes(permission ? 1 : 0);
      }
      expect(resolver.hasAnyScopedPermission).toHaveBeenCalledWith(tenant, 'user', 'user-sub', ['alerts.alerts.read'], undefined, expect.any(String));
    } finally {
      keys.forEach((key, index) => { if (before[index] === undefined) delete process.env[key]; else process.env[key] = before[index]; });
    }
  });

  it.each([
    ['POST', '/api/alerts/incidents/incident-a'],
    ['POST', '/api/media/alerts/alert-a/preview'],
    ['POST', '/api/media/alerts/alert-a/download'],
    ['POST', '/api/media/alerts/alert-a/clip'],
    ['GET', '/api/alerts/incidents/incident-a/extra'],
    ['GET', '/api/media/alerts/alert-a/preview/extra'],
    ['GET', '/api/media/alerts/alert-a/download/extra'],
    ['GET', '/api/media/alerts/alert-a/clip/extra'],
    ['GET', '/api/alerts/incidents/'],
    ['GET', '/api/media/alerts/alert-a/snapshot'],
  ])('keeps unrelated or unbounded alert reads denied: %s %s', async (method, url) => {
    const { guard, resolver } = createGuard(['alerts.alerts.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method, url }))).rejects.toThrow('insufficient permission');
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', '/api/media/recordings/recording-a/clip', true],
    ['HEAD', '/api/media/recordings/recording-a/clip', true],
    ['HEAD', '/api/media/recordings/recording-a/thumbnail', true],
    ['GET', '/api/media/recordings/recording-a/thumbnail', true],
    ['GET', '/api/media/recordings/recording-a/clip/extra', false],
    ['GET', '/api/media/recordings/recording-a/metadata', false],
    ['GET', '/api/media/alerts/alert-a/snapshot', false],
    ['POST', '/api/media/recordings/recording-a/clip', false],
  ])('limits scoped recording bytes admission to owner-checked GET routes: %s %s', async (method, url, allowed) => {
    const { guard, resolver } = createGuard(['recording.files.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    const admission = guard.canActivate(createHttpContext({ user: baseUser(), method, url }));
    if (allowed) {
      await expect(admission).resolves.toBe(true);
      expect(resolver.hasAnyScopedPermission).toHaveBeenCalled();
    } else {
      await expect(admission).rejects.toThrow('insufficient permission');
      expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['GET', '/api/alerts/taxonomy'],
    ['GET', '/api/alerts/facets'],
    ['GET', '/api/alerts/preferences'],
    ['PATCH', '/api/alerts/preferences'],
  ])('admits scoped alert workspace route %s %s', async (method, url) => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['alerts.alerts.read']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url,
      method,
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(resolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'demo',
      'user',
      'user-sub',
      ['alerts.alerts.read'],
      undefined,
      expect.any(String),
    );
  });

  it.each([
    ['GET', '/api/alerts/facets/extra'],
    ['POST', '/api/alerts/facets'],
    ['POST', '/api/alerts/preferences'],
    ['PATCH', '/api/alerts/preferences/extra'],
  ])('does not admit unrelated workspace route %s %s', async (method, url) => {
    const { guard, resolver } = createGuard(['alerts.alerts.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method, url })))
      .rejects.toThrow('insufficient permission');
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it.each(['/api/alerts/facets', '/api/alerts/preferences'])(
    'denies %s without a matching scoped permission', async (url) => {
      const { guard, resolver } = createGuard(['alerts.alerts.read']);
      jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(false);
      await expect(guard.canActivate(createHttpContext({ user: baseUser(), method: 'GET', url })))
        .rejects.toThrow('insufficient permission');
    },
  );

  it('does not use a different camera binding for a targeted facet request', async () => {
    const { guard, resolver } = createGuard(['alerts.alerts.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext({
      user: baseUser(), method: 'GET', url: '/api/alerts/facets', query: { cameraId: 'other-camera' },
    }))).rejects.toThrow('insufficient permission');
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('checks scoped workspace admission against the authenticated tenant', async () => {
    const { guard, resolver } = createGuard(['alerts.alerts.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockImplementation(async (tenant) => tenant === 'tenant-a');
    await expect(guard.canActivate(createHttpContext({
      user: baseUser({ tenantId: 'tenant-b' }), method: 'GET', url: '/api/alerts/preferences',
    }))).rejects.toThrow('insufficient permission');
    expect(resolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'tenant-b', 'user', 'user-sub', ['alerts.alerts.read'], undefined, expect.any(String),
    );
  });

  it.each([
    ['GET','/api/operations-ledger/visits','listVisits','operations.ledger_visits.read'],
    ['GET','/api/operations-ledger/visits/choices','listVisitChoices','operations.ledger_visits.read'],
    ['POST','/api/operations-ledger/visits','createVisit','operations.ledger_visits.write'],
    ['POST','/api/operations-ledger/visits/actions','transitionVisit','operations.ledger_visits.write'],
  ] as const)('uses only a scoped prefilter for %s %s with a site selector', async (method,url,handler,permission) => {
    const {guard,resolver}=createGuard([permission]);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const request={user:baseUser(),method,url,query:method==='GET'?{siteId:'site-a'}:undefined,
      body:method==='POST'?{siteId:'site-a'}:undefined};
    const context=createHttpContext(request);
    Object.assign(context,{getClass:()=>OperationsLedgerController,getHandler:()=>OperationsLedgerController.prototype[handler]});
    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.hasAnyScopedPermission).toHaveBeenCalledWith('demo','user','user-sub',[permission],undefined,expect.any(String));
  });
  it.each([['list','/api/topology/supervision-configurations/list'],['read','/api/topology/supervision-configurations/read']] as const)('prefilters scoped supervision %s only before owner authorization', async (handler,url) => {
    const {guard,resolver}=createGuard(['topology.supervision.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const context=createHttpContext({user:baseUser(),method:'POST',url,body:{siteId:'site-a'}});
    Object.assign(context,{getClass:()=>SupervisionConfigurationController,getHandler:()=>SupervisionConfigurationController.prototype[handler]});
    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('does not prefilter supervision save as a read', async () => {
    const {guard,resolver}=createGuard(['topology.supervision.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    const context=createHttpContext({user:baseUser(),method:'POST',url:'/api/topology/supervision-configurations',body:{siteId:'site-a'}});
    Object.assign(context,{getClass:()=>SupervisionConfigurationController,getHandler:()=>SupervisionConfigurationController.prototype.save});
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });
  it('does not apply the visit prefilter to another handler or permission', async () => {
    const {guard,resolver}=createGuard(['operations.ledger.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    const context=createHttpContext({user:baseUser(),method:'GET',url:'/api/operations-ledger/visits',query:{siteId:'site-a'}});
    Object.assign(context,{getClass:()=>OperationsLedgerController,getHandler:()=>OperationsLedgerController.prototype.listEvents});
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('treats operations ledger routes as scope-aware', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['operations.ledger.read']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue(['operations.ledger.read']),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url: '/api/operations-ledger/events?siteId=site-1',
      method: 'GET',
      query: { siteId: 'site-1' },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('checks the canonical ticket action camera before admitting a scoped co-worker', async () => {
    const permission = 'operations.events.review';
    const { guard, resolver } = createGuard([permission]);
    jest.mocked(resolver.resolvePermissions).mockImplementation(async (_tenant, _type, _id, scope) =>
      scope?.siteId === 'site-a' && scope?.cameraId === 'camera-a' ? [permission] : []);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    const request = { user: baseUser(), method: 'POST', url: '/api/ticketing/command-tower/v3/ticket-actions', ip: '127.0.0.1' };

    await expect(guard.canActivate(createHttpContext({ ...request, query: { siteId: 'site-a', registryId: 'camera-a' } })))
      .resolves.toBe(true);
    expect(resolver.resolvePermissions).toHaveBeenLastCalledWith('demo', 'user', 'user-sub',
      { siteId: 'site-a', cameraId: 'camera-a', sourceIp: '127.0.0.1' }, expect.any(String));

    await expect(guard.canActivate(createHttpContext({ ...request,
      query: { siteId: 'site-a', registryId: 'other-camera' }, body: { cameraId: 'camera-a' } })))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', '/api/mobile/v1/cameras', 'camera.registry.read'],
    ['GET', '/api/mobile/v1/alerts/alert-1', 'alerts.alerts.read'],
    [
      'POST',
      '/api/mobile/v1/alerts/alert-1/acknowledge',
      'alerts.alerts.write',
    ],
    [
      'POST',
      '/api/mobile/v1/recordings/recording-1/exports',
      'recording.signed_urls.export',
    ],
  ])(
    'treats %s %s as a scope-aware mobile owner route',
    async (method, url, permission) => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue([permission]),
      } as unknown as Reflector;
      const resolver = {
        resolvePermissions: jest.fn().mockResolvedValue([]),
        hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
        recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
      } as unknown as PermissionsResolverService;
      const guard = new PermissionsGuard(reflector, resolver);
      const context = createHttpContext({
        user: baseUser({ roles: ['viewer'], permissions: [] }),
        url,
        method,
      });

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(resolver.hasAnyScopedPermission).toHaveBeenCalledWith(
        'demo',
        'user',
        'user-sub',
        [permission],
        undefined,
        expect.any(String),
      );
    },
  );

  it.each([
    ['PATCH', '/api/mobile/v1/live/sd-demand-leases/sdh_123'],
    ['DELETE', '/api/mobile/v1/live/sd-demand-leases/sdh_123'],
    ['PATCH', '/api/mobile/v1/live/compatibility-leases/sdh_123'],
    ['DELETE', '/api/mobile/v1/live/compatibility-leases/sdh_123'],
    ['PATCH', '/api/mobile/v1/live/whep/demo/agent/camera/sd/whep/session'],
    ['DELETE', '/api/mobile/v1/live/whep/demo/agent/camera/sd/whep/session'],
  ])('admits scoped live continuation only with a current stream grant: %s %s', async (method, url) => {
    const { guard, resolver } = createGuard(['camera.streams.read']);
    const request = { user: baseUser(), method, url };
    await expect(guard.canActivate(createHttpContext(request))).rejects.toBeInstanceOf(ForbiddenException);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext(request))).resolves.toBe(true);
    expect(resolver.hasAnyScopedPermission).toHaveBeenLastCalledWith(
      'demo', 'user', 'user-sub', ['camera.streams.read'], undefined, expect.any(String),
    );
  });

  it.each([
    ['PUT', '/api/mobile/v1/live/sd-demand-leases/sdh_123', undefined],
    ['PATCH', '/api/mobile/v1/live/sd-demand-leases', undefined],
    ['PATCH', '/api/mobile/v1/live/sd-demand-leases/sdh_123/unrelated', undefined],
    ['PATCH', '/api/mobile/v1/profile', undefined],
    ['DELETE', '/api/mobile/v1/devices/device-a', undefined],
    ['PATCH', '/api/mobile/v1/live/sd-demand-leases/sdh_123', { cameraId: 'forbidden-camera' }],
  ])('keeps unrelated or explicitly denied mobile mutations closed: %s %s', async (method, url, body) => {
    const { guard, resolver } = createGuard(['camera.streams.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    await expect(guard.canActivate(createHttpContext({ user: baseUser(), method, url, body })))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it.each([
    ['PATCH', 'foreign-lease'], ['DELETE', 'foreign-lease'],
    ['PATCH', 'revoked-camera'], ['DELETE', 'revoked-camera'],
  ])('preserves live owner denial after scoped route admission: %s %s', async (method, denial) => {
    const { guard, resolver } = createGuard(['camera.streams.read']);
    jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
    const user = baseUser();
    await expect(guard.canActivate(createHttpContext({
      user, method, url: '/api/mobile/v1/live/sd-demand-leases/sdh_123',
    }))).resolves.toBe(true);
    const owner = {
      identity: jest.fn().mockReturnValue({ tenantId: 'demo', ownerSubject: user.sub }),
      leaseContext: jest.fn().mockResolvedValue({ state: 'active', agentId: 'agent-a', cameraId: 'camera-a' }),
      renewSd: jest.fn(), releaseSd: jest.fn(),
    };
    const authorizeStreamAccess = jest.fn().mockResolvedValue(undefined);
    if (denial === 'foreign-lease') owner.leaseContext.mockRejectedValue(new ForbiddenException('lease access denied'));
    else authorizeStreamAccess.mockRejectedValue(new ForbiddenException('camera access denied'));
    const leases = new LiveSdTranscodeLeaseService({ authorizeStreamAccess } as never, owner as never);
    await expect(method === 'PATCH'
      ? leases.renewLease('sdh_123', {}, 'demo', user, undefined, true)
      : leases.releaseLease('sdh_123', { reason: 'route_changed' }, 'demo', user, undefined, true))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(owner.leaseContext).toHaveBeenCalledWith('sd_viewer', 'demo', 'sdh_123', user.sub);
    expect(owner.renewSd).not.toHaveBeenCalled();
    expect(owner.releaseSd).not.toHaveBeenCalled();
  });

  it('treats live rtsp access as a scope-aware route', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['camera.streams.read']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue(['camera.streams.read']),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url: '/api/live/rtsp-access?agentId=veyviz_mall_floor3&cameraId=cam-01&variant=hd_ai',
      query: {
        agentId: 'veyviz_mall_floor3',
        cameraId: 'cam-01',
        variant: 'hd_ai',
      },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('treats live HD status as a target-scoped permission check', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['camera.streams.read']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue(['camera.streams.read']),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url: '/api/live/hd-status?agentId=agent-1&cameraId=camera-1',
      method: 'GET',
      query: { agentId: 'agent-1', cameraId: 'camera-1' },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
    expect(
      (resolver.resolvePermissions as jest.Mock).mock.calls[0][3],
    ).toMatchObject({
      cameraId: 'camera-1',
    });
  });

  it('treats AI rule criteria routes as camera-scoped topology checks', async () => {
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue(['topology.ai_rule_criteria.read']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest
        .fn()
        .mockResolvedValue(['topology.ai_rule_criteria.read']),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url: '/api/topology/cameras/agent-1-cam-01/ai-rule-criteria',
      method: 'GET',
      params: { registryId: 'agent-1-cam-01' },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
    expect(
      (resolver.resolvePermissions as jest.Mock).mock.calls[0][3],
    ).toMatchObject({
      cameraId: 'agent-1-cam-01',
    });
  });

  it('rejects camera-targeted AI criteria routes when only another scoped binding exists', async () => {
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue(['topology.ai_rule_criteria.read']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url: '/api/topology/cameras/agent-2-cam-99/ai-rule-criteria',
      method: 'GET',
      params: { registryId: 'agent-2-cam-99' },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
    expect(
      (resolver.resolvePermissions as jest.Mock).mock.calls[0][3],
    ).toMatchObject({
      cameraId: 'agent-2-cam-99',
    });
  });

  it('rejects topology camera routes when the body camera id disagrees with the path camera id', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['topology.polygons.write']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest
        .fn()
        .mockResolvedValue(['topology.polygons.write']),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({ roles: ['admin'], permissions: [] }),
      url: '/api/topology/cameras/agent-2-cam-99/calibration',
      method: 'PUT',
      params: { registryId: 'agent-2-cam-99' },
      body: { registryId: 'agent-1-cam-01' },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(resolver.resolvePermissions).not.toHaveBeenCalled();
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('keeps trusted source-IP context for tenant-wide Watchlist grants without site scope', async () => {
    process.env.API_TRUSTED_PROXY_CIDRS = '10.0.0.0/8';
    const { guard, resolver } = createGuard(['watchlist.people.read']);
    jest
      .mocked(resolver.resolvePermissions)
      .mockImplementation(async (_tenant, _type, _id, scope) =>
        scope?.sourceIp === '203.0.113.10' ? ['watchlist.people.read'] : [],
      );

    await expect(
      guard.canActivate(
        createHttpContext({
          user: baseUser(),
          method: 'GET',
          url: '/api/watchlist?siteId=site-a',
          query: { siteId: 'site-a' },
          headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.2' },
          socket: { remoteAddress: '10.1.2.3' },
        }),
      ),
    ).resolves.toBe(true);
    expect(resolver.resolvePermissions).toHaveBeenCalledWith(
      'demo',
      'user',
      'user-sub',
      { sourceIp: '203.0.113.10' },
      expect.any(String),
    );
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it.each([
    [
      'GET',
      '/api/topology/cameras/agent-1-cam-01/calibration',
      'topology.polygons.read',
    ],
    [
      'GET',
      '/api/topology/cameras/agent-1-cam-01/calibration?version=1',
      'topology.polygons.read',
    ],
    [
      'PUT',
      '/api/topology/cameras/agent-1-cam-01/calibration',
      'topology.polygons.write',
    ],
    [
      'POST',
      '/api/topology/cameras/agent-1-cam-01/calibration/publish',
      'topology.polygons.write',
    ],
    [
      'GET',
      '/api/topology/cameras/agent-1-cam-01/calibration-frame/image?frameId=frame-1',
      'topology.polygons.read',
    ],
    [
      'GET',
      '/api/topology/cameras/agent-1-cam-01/calibration-readiness',
      'topology.polygons.read',
    ],
    [
      'DELETE',
      '/api/topology/cameras/agent-1-cam-01/calibration',
      'topology.polygons.delete',
    ],
  ])(
    'treats %s %s as camera-scoped topology permission checks',
    async (method, url, permission) => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue([permission]),
      } as unknown as Reflector;
      const resolver = {
        resolvePermissions: jest.fn().mockResolvedValue([permission]),
        hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
        recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
      } as unknown as PermissionsResolverService;
      const guard = new PermissionsGuard(reflector, resolver);
      const context = createHttpContext({
        user: baseUser({ roles: ['admin'], permissions: [] }),
        url,
        method,
        params: { registryId: 'agent-1-cam-01' },
      });

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
      expect(
        (resolver.resolvePermissions as jest.Mock).mock.calls[0][3],
      ).toMatchObject({
        cameraId: 'agent-1-cam-01',
      });
    },
  );

  it('denies a historical calibration after camera revocation or for another scoped camera', async () => {
    let allowed = true;
    const permission = 'topology.polygons.read';
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue([permission]) } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest.fn(async (_tenant: string, _type: string, _id: string, scope?: { cameraId?: string }) =>
        allowed && scope?.cameraId === 'agent-1-cam-01' ? [permission] : []),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const request = (registryId: string) => createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }), method: 'GET',
      url: `/api/topology/cameras/${registryId}/calibration?version=1`, params: { registryId },
    });
    await expect(guard.canActivate(request('agent-1-cam-01'))).resolves.toBe(true);
    await expect(guard.canActivate(request('agent-2-cam-99'))).rejects.toBeInstanceOf(ForbiddenException);
    allowed = false;
    await expect(guard.canActivate(request('agent-1-cam-01'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('treats service-client calibration readiness callbacks as camera scoped when registryId is in the body', async () => {
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue(['topology.calibration_readiness.write']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest
        .fn()
        .mockResolvedValue(['topology.calibration_readiness.write']),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({
        sub: 'ai-calibration-worker',
        principalType: 'client',
        roles: ['client'],
      }),
      url: '/api/topology/calibration-readiness',
      method: 'POST',
      body: { registryId: 'agent-1-cam-01' },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
    expect(
      (resolver.resolvePermissions as jest.Mock).mock.calls[0][3],
    ).toMatchObject({
      cameraId: 'agent-1-cam-01',
    });
  });

  it('treats live HD lease creation as a scope-aware route', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['camera.streams.read']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue(['camera.streams.read']),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url: '/api/live/hd-leases',
      method: 'POST',
      body: { agentId: 'agent-1', cameraId: 'camera-1' },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
    expect(
      (resolver.resolvePermissions as jest.Mock).mock.calls[0][3],
    ).toMatchObject({
      cameraId: 'camera-1',
    });
  });

  it('treats PTZ camId payloads as target-scoped permission checks', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['camera.ptz.control']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue(['camera.ptz.control']),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({ roles: ['admin'], permissions: [] }),
      url: '/api/live/ptz',
      method: 'POST',
      body: { agentId: 'agent-1', camId: 'camera-1', action: 'left' },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
    expect(
      (resolver.resolvePermissions as jest.Mock).mock.calls[0][3],
    ).toMatchObject({
      cameraId: 'camera-1',
    });
  });

  it('ignores forwarded IP headers unless the direct caller is trusted', async () => {
    const { guard, resolver } = createGuard(
      ['alerts.alerts.read'],
      ['alerts.alerts.read'],
    );
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url: '/api/alerts',
      headers: {
        'x-forwarded-for': '203.0.113.10',
      },
      socket: { remoteAddress: '::ffff:127.0.0.1' },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(
      (resolver.resolvePermissions as jest.Mock).mock.calls[0][3],
    ).toMatchObject({
      sourceIp: '127.0.0.1',
    });
  });

  it('uses forwarded IP headers only when the direct caller matches trusted proxy CIDRs', async () => {
    process.env.API_TRUSTED_PROXY_CIDRS = '10.0.0.0/8';
    const { guard, resolver } = createGuard(
      ['alerts.alerts.read'],
      ['alerts.alerts.read'],
    );
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url: '/api/alerts',
      headers: {
        'x-forwarded-for': '203.0.113.10, 10.0.0.2',
      },
      socket: { remoteAddress: '10.1.2.3' },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(
      (resolver.resolvePermissions as jest.Mock).mock.calls[0][3],
    ).toMatchObject({
      sourceIp: '203.0.113.10',
    });
  });

  it('propagates request ids to downstream permission resolution calls', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['camera.streams.read']),
    } as unknown as Reflector;
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as unknown as PermissionsResolverService;
    const guard = new PermissionsGuard(reflector, resolver);
    const context = createHttpContext({
      user: baseUser({ roles: ['viewer'], permissions: [] }),
      url: '/api/live/cameras',
      headers: {
        'x-request-id': 'req-guard-123',
      },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect((resolver.resolvePermissions as jest.Mock).mock.calls[0][4]).toBe(
      'req-guard-123',
    );
    expect(
      (resolver.hasAnyScopedPermission as jest.Mock).mock.calls[0][5],
    ).toBe('req-guard-123');
  });

  it('binds cache identity to authenticated reads and bypasses mutations/admin routes', async () => {
    const { guard, resolver } = createGuard(
      ['alerts.alerts.read'],
      ['alerts.alerts.read'],
    );
    const user = baseUser({ sid: 'sid-a', raw: { auth_time: 42 } });

    await guard.canActivate(
      createHttpContext({
        user,
        method: 'GET',
        url: '/api/alerts',
      }),
    );
    expect((resolver.resolvePermissions as jest.Mock).mock.calls[0][5]).toEqual(
      {
        operation: 'read',
        sessionId: 'sid-a',
        sessionKind: 'sid',
        sessionVersion: 42,
      },
    );

    await guard.canActivate(
      createHttpContext({
        user,
        method: 'POST',
        url: '/api/alerts',
      }),
    );
    expect(
      (resolver.resolvePermissions as jest.Mock).mock.calls[1][5],
    ).toMatchObject({
      operation: 'mutation',
    });

    await guard.canActivate(
      createHttpContext({
        user,
        method: 'GET',
        url: '/api/iam/roles',
      }),
    );
    expect(
      (resolver.resolvePermissions as jest.Mock).mock.calls[2][5],
    ).toMatchObject({
      operation: 'admin',
    });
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
