describe('ApiDomainModule route wiring', () => {
  const originalRouteGroups = process.env.API_GATEWAY_ROUTE_GROUPS;
  const originalWsTicketSecret = process.env.WS_TICKET_SECRET;

  afterEach(() => {
    if (originalRouteGroups === undefined) {
      delete process.env.API_GATEWAY_ROUTE_GROUPS;
    } else {
      process.env.API_GATEWAY_ROUTE_GROUPS = originalRouteGroups;
    }
    if (originalWsTicketSecret === undefined) {
      delete process.env.WS_TICKET_SECRET;
    } else {
      process.env.WS_TICKET_SECRET = originalWsTicketSecret;
    }
    jest.resetModules();
  });

  it('includes live lease dependencies in the core bundle used by api-gateway-core', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'core';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildRouteBundle } = await import('./api-domain.module');
    const bundle = buildRouteBundle(['core']);
    const providerNames = bundle.providers.map((provider) => provider.name);
    expect(providerNames).toEqual(expect.arrayContaining(['MobileReadService', 'RecordingsService', 'RtspAuthService']));

    expect(providerNames).toEqual(
      expect.arrayContaining([
        'LiveService',
        'LiveControlClient',
        'LiveHdLeaseService',
        'LiveSdTranscodeLeaseService',
      ]),
    );
    expect(providerNames).not.toContain('RedisLiveHdLeaseStore');
    expect(providerNames).not.toContain('RedisLiveSdTranscodeLeaseStore');
  });

  it('carries native historical routes and a single signer through core and combined Recordings groups', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'core';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildRouteBundle, buildHistoricalGrantIssuerProviders } = await import('./api-domain.module');
    for (const groups of [['core'], ['core', 'recordings']] as const) {
      const bundle = buildRouteBundle([...groups]);
      expect(bundle.controllers.filter(controller => controller.name === 'HistoricalSessionsController')).toHaveLength(1);
      expect(bundle.controllers.filter(controller => controller.name === 'RecordingExportsController')).toHaveLength(1);
      expect(bundle.providers.filter(provider => provider.name === 'MobileRecordingExportProxyService')).toHaveLength(1);
      expect(bundle.providers.filter(provider => provider.name === 'HistoricalSessionsService')).toHaveLength(1);
      expect(bundle.providers.filter(provider => provider.name === 'RtspAuthService')).toHaveLength(1);
      const aliases = buildHistoricalGrantIssuerProviders(groups);
      expect(aliases).toHaveLength(1);
      expect(aliases[0]?.useExisting.name).toBe('RtspAuthService');
    }
    expect(buildRouteBundle(['alerts']).controllers.map(controller => controller.name)).not.toContain('HistoricalSessionsController');
    expect(buildHistoricalGrantIssuerProviders(['alerts'])).toEqual([]);
  });

  it('carries the platform operator console in core, so no capability flag can drop it', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'core';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildRouteBundle } = await import('./api-domain.module');

    const core = buildRouteBundle(['core']);
    expect(core.controllers.map((item) => item.name)).toContain(
      'PlatformTenantsController',
    );
    expect(core.providers.map((item) => item.name)).toContain(
      'PlatformTenantsService',
    );
    // THE STAFF SURFACE IS CORE FOR THE SAME REASON, and pinned here rather than assumed. Put in a
    // capability group it would be absent from any cell that does not license that capability, and
    // the console's Staff screen would 404 on a deployment where every other operator function
    // works — the shape that is hardest to diagnose, because nothing is broken except one flag.
    expect(core.controllers.map((item) => item.name)).toContain(
      'PlatformOperatorsController',
    );
    expect(core.providers.map((item) => item.name)).toContain(
      'PlatformOperatorsService',
    );

    const alertsOnly = buildRouteBundle(['alerts']);
    expect(alertsOnly.controllers.map((item) => item.name)).not.toContain(
      'PlatformTenantsController',
    );
    expect(alertsOnly.controllers.map((item) => item.name)).not.toContain(
      'PlatformOperatorsController',
    );
  });

  it('exposes health on an alerts-only gateway for load balancer checks', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'alerts';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildMobileLivePreviewTicketProviders, buildRouteBundle } =
      await import('./api-domain.module');
    const bundle = buildRouteBundle(['alerts']);
    const controllerNames = bundle.controllers.map(
      (controller) => controller.name,
    );
    const providerNames = bundle.providers.map((provider) => provider.name);

    expect(controllerNames).toEqual(
      expect.arrayContaining([
        'HealthController',
        'ResponsePolicyController',
        'ResponsePolicyFollowUpController',
        'AlertsController',
        'MediaController',
      ]),
    );
    expect(controllerNames.indexOf('ResponsePolicyController')).toBeLessThan(controllerNames.indexOf('AlertsController'));
    expect(providerNames).toEqual(
      expect.arrayContaining(['MediaService', 'StorageService', 'ResponsePolicyFollowUpChoicesService', 'OperationsLedgerService', 'OperationsLedgerObjectAuth', 'IamService']),
    );
    expect(buildMobileLivePreviewTicketProviders(['alerts'])).toEqual([]);
  });

  it('registers the mobile preview ticket alias only with the core ticket authority', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'core';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildMobileLivePreviewTicketProviders } = await import(
      './api-domain.module'
    );

    expect(buildMobileLivePreviewTicketProviders(['core'])).toHaveLength(1);
    expect(buildMobileLivePreviewTicketProviders(['alerts'])).toHaveLength(0);
  });

  it('routes connector heartbeats through the topology bundle used by api-gateway-core', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'topology';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildRouteBundle } = await import('./api-domain.module');
    const bundle = buildRouteBundle(['topology']);
    const controllerNames = bundle.controllers.map(
      (controller) => controller.name,
    );
    const providerNames = bundle.providers.map((provider) => provider.name);

    expect(controllerNames).toEqual(
      expect.arrayContaining(['HeartbeatsController']),
    );
    expect(providerNames).toEqual(
      expect.arrayContaining(['HeartbeatsService']),
    );
  });

  it('routes service-client recording media ingest through the recordings bundle used by api-gateway-core', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'recordings';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildRouteBundle, buildHistoricalGrantIssuerProviders } = await import('./api-domain.module');
    const bundle = buildRouteBundle(['recordings']);
    const controllerNames = bundle.controllers.map(
      (controller) => controller.name,
    );
    const providerNames = bundle.providers.map((provider) => provider.name);

    expect(controllerNames).toEqual(
      expect.arrayContaining(['RecordingsController', 'GatewayRecordingCatalogController', 'HistoricalSessionsController', 'HistoricalDeviceSessionsController', 'MediaController']),
    );
    expect(providerNames).toEqual(
      expect.arrayContaining([
        'RecordingsService',
        'GatewayRecordingCatalogService',
        'HistoricalSessionsService',
        'HistoricalDeviceSessionsService',
        'RtspAuthService',
        'MediaService',
        'StorageService',
      ]),
    );
    const issuers = buildHistoricalGrantIssuerProviders(['recordings']);
    expect(issuers).toHaveLength(1);
    expect(issuers[0]?.useExisting.name).toBe('RtspAuthService');
    expect(buildHistoricalGrantIssuerProviders(['alerts'])).toEqual([]);
  });

  it('registers the internal Reports-to-Forensics bridge with the Forensics service', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'forensics';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildRouteBundle } = await import('./api-domain.module');
    const bundle = buildRouteBundle(['forensics']);

    expect(bundle.controllers.map((controller) => controller.name)).toContain(
      'ForensicsReportSummaryInternalController',
    );
    expect(bundle.providers.map((provider) => provider.name)).toContain(
      'ForensicsService',
    );
    expect(bundle.controllers.map(controller => controller.name)).toContain('MediaController');
    expect(bundle.providers.map(provider => provider.name)).toEqual(expect.arrayContaining(['MediaService','StorageService']));
  });
  it('registers report generation authority with Reports and its existing service', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS='reports';
    process.env.WS_TICKET_SECRET='test-secret-with-enough-length';
    jest.resetModules();
    const {buildRouteBundle}=await import('./api-domain.module');
    const bundle=buildRouteBundle(['reports']);
    expect(bundle.controllers.map(controller=>controller.name)).toEqual(expect.arrayContaining([
      'ReportsController','ReportGenerationAuthorityInternalController']));
    expect(bundle.providers.map(provider=>provider.name)).toContain('ReportsService');
  });

  it('routes supervision drafts through the actual topology bundle and excludes alerts-only', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'topology';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildRouteBundle } = await import('./api-domain.module');
    const topology = buildRouteBundle(['topology']);
    expect(topology.controllers.map(item => item.name)).toContain('SupervisionConfigurationController');
    expect(topology.providers.map(item => item.name)).toContain('SupervisionConfigurationService');
    expect(buildRouteBundle(['alerts']).controllers.map(item => item.name)).not.toContain('SupervisionConfigurationController');
  });

  it('registers authenticated camera coverage observation in core and excludes alerts-only', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'core';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildRouteBundle } = await import('./api-domain.module');
    const core = buildRouteBundle(['core']);
    expect(core.controllers.map(item => item.name)).toContain('PolicyCoverageObservationController');
    expect(core.providers.map(item => item.name)).toEqual(expect.arrayContaining([
      'PolicyCoverageObservationService', 'PolicyCoverageObservationGuard', 'LiveControlClient',
    ]));
    expect(buildRouteBundle(['alerts']).controllers.map(item => item.name)).not.toContain('PolicyCoverageObservationController');
  });

});
