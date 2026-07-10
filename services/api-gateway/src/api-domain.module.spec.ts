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

    expect(providerNames).toEqual(
      expect.arrayContaining([
        'LiveService',
        'LiveHdLeaseService',
        'LiveSdTranscodeLeaseService',
        'RedisLiveHdLeaseStore',
        'RedisLiveSdTranscodeLeaseStore',
      ]),
    );
  });

  it('exposes health on an alerts-only gateway for load balancer checks', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'alerts';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildRouteBundle } = await import('./api-domain.module');
    const bundle = buildRouteBundle(['alerts']);
    const controllerNames = bundle.controllers.map(
      (controller) => controller.name,
    );
    const providerNames = bundle.providers.map((provider) => provider.name);

    expect(controllerNames).toEqual(
      expect.arrayContaining([
        'HealthController',
        'AlertsController',
        'MediaController',
      ]),
    );
    expect(providerNames).toEqual(
      expect.arrayContaining(['MediaService', 'StorageService']),
    );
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
    const { buildRouteBundle } = await import('./api-domain.module');
    const bundle = buildRouteBundle(['recordings']);
    const controllerNames = bundle.controllers.map(
      (controller) => controller.name,
    );
    const providerNames = bundle.providers.map((provider) => provider.name);

    expect(controllerNames).toEqual(
      expect.arrayContaining(['RecordingsController', 'MediaController']),
    );
    expect(providerNames).toEqual(
      expect.arrayContaining([
        'RecordingsService',
        'MediaService',
        'StorageService',
      ]),
    );
  });

  it('routes the mobile auth facade through the mobile bundle', async () => {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'mobile';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
    const { buildRouteBundle } = await import('./api-domain.module');
    const bundle = buildRouteBundle(['mobile']);
    const controllerNames = bundle.controllers.map(
      (controller) => controller.name,
    );
    const providerNames = bundle.providers.map((provider) => provider.name);

    expect(controllerNames).toEqual(
      expect.arrayContaining(['HealthController', 'MobileAuthController']),
    );
    expect(providerNames).toEqual(
      expect.arrayContaining([
        'MobileAuthService',
        'MobileFeatureFlagsService',
        'MobilePriorityService',
        'MobileCameraGroupsService',
        'MobileDashboardComposerService',
        'MobileStreamTokenService',
        'MobileWhepProxyService',
        'MobileRecordingPlaybackService',
        'MobileRecordingExportsService',
        'MobileAnalyticsSummaryService',
        'MobilePushDeliveryWorkerService',
        'LiveService',
        'MediaService',
        'StorageService',
      ]),
    );
  });
});
