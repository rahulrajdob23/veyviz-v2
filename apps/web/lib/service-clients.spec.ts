import {
  buildBootstrapBundleFilename,
  formatPermissionModelLabel,
  formatOnboardingState,
  formatPurposeLabel,
  normalizeBootstrapBundle,
  normalizeIntegrationSync,
  normalizeWebhookPolicy,
  normalizeServiceClientCertificates,
  normalizeServiceClientCollection,
  normalizeServiceClientDetail,
  normalizeWatchlistSync,
  resolveServiceClientRequestedCapabilities,
  resolveIssueBootstrapDisabledReason,
  buildServiceClientMachinePrincipalOptions,
} from './service-clients';

describe('service-client helpers', () => {
  it('formats onboarding states with truthful labels', () => {
    expect(formatOnboardingState('certificate_active')).toBe('Certificate active');
    expect(formatOnboardingState('bootstrap_issued')).toBe('Bootstrap issued');
    expect(formatOnboardingState('')).toBe('Not onboarded');
  });

  it('derives bootstrap disabled reasons from the active certificate and blocked states', () => {
    expect(
      resolveIssueBootstrapDisabledReason({
        adminStatus: 'bootstrap_blocked',
      }),
    ).toContain('This blocks new enrollment only');

    expect(
      resolveIssueBootstrapDisabledReason({
        onboardingState: 'certificate_active',
      }),
    ).toContain('Re-enrollment requires revoking the active certificate first');
  });

  it('normalizes collection payloads into scoped capability previews', () => {
    const clients = normalizeServiceClientCollection({
      items: [
        {
          clientId: 'vendor-face-ai-prod',
          displayName: 'Vendor Face AI Prod',
          requestedPurposes: ['watchlist_sync', 'self_cert_rotation'],
          certificateSummary: {
            status: 'active',
            fingerprint: 'AA:BB',
          },
        },
      ],
    });

    expect(clients).toHaveLength(1);
    expect(clients[0]?.requestedPurposes).toEqual(['watchlist_sync', 'self_cert_rotation']);
    expect(clients[0]?.requestedCapabilities).toEqual([
      'watchlist.sync.read',
      'service_identity.cert_rotation.execute',
    ]);
    expect(clients[0]?.permissionModel).toBe('scoped_runtime_bundle_v2');
    expect(clients[0]?.effectiveRuntimePermissions).toEqual([
      'watchlist.sync.read',
      'service_identity.cert_rotation.execute',
    ]);
    expect(clients[0]?.onboardingState).toBe('certificate_active');
    expect(clients[0]?.certificateSummary?.fingerprint).toBe('AA:BB');
  });

  it('formats scoped and legacy bundle labels and purpose names', () => {
    expect(formatPermissionModelLabel('scoped_runtime_bundle_v2')).toBe('Scoped runtime bundle v2');
    expect(formatPermissionModelLabel('legacy_full_runtime_bundle_v1')).toBe(
      'Legacy full runtime bundle v1',
    );
    expect(formatPurposeLabel('self_cert_rotation')).toBe('Self cert rotation');
  });

  it('exposes AI rule measurements as a scoped runtime capability', () => {
    expect(resolveServiceClientRequestedCapabilities(['ai_rule_measurements_ingest'])).toEqual([
      'topology.ai_rule_measurements.ingest',
    ]);
    expect(formatPurposeLabel('ai_rule_measurements_ingest')).toBe('AI rule measurements ingest');
  });

  it('builds machine principal options from registered service clients without granting live-read permissions', () => {
    const options = buildServiceClientMachinePrincipalOptions([
      {
        clientId: 'kgf-ai-vendor',
        displayName: 'KGF AI Vendor',
        vendor: 'Vendor Co',
        owner: 'Operations',
        adminStatus: 'active',
        onboardingState: 'certificate_active',
        requestedPurposes: ['ai_rule_measurements_ingest'],
        requestedCapabilities: ['topology.ai_rule_measurements.ingest'],
        watchlistSyncEnabled: false,
        grantedRuntimePermissions: ['topology.ai_rule_measurements.ingest'],
        effectiveRuntimePermissions: ['topology.ai_rule_measurements.ingest'],
      },
    ]);

    expect(
      resolveServiceClientRequestedCapabilities(['ai_rule_measurements_ingest']),
    ).not.toContain('camera.streams.read');
    expect(options).toEqual([
      {
        value: 'kgf-ai-vendor',
        label: 'KGF AI Vendor (kgf-ai-vendor)',
        description: 'Vendor Co · Operations · active · certificate_active',
      },
    ]);
  });

  it('normalizes bootstrap bundle payloads', () => {
    const bundle = normalizeBootstrapBundle({
      clientId: 'vendor-face-ai-prod',
      bootstrapToken: 'token',
      expiresAt: '2026-08-14T12:00:00Z',
      caCertificatePem: '-----BEGIN CERTIFICATE-----',
      caCertificateFingerprint: 'AA:BB',
      bootstrapEndpoint: '/ingest-bootstrap/api/service-clients/bootstrap-cert',
      rotateEndpoint: '/ingest-api/api/service-clients/rotate-cert',
      aiRuleMeasurementsIngestEndpoint: '/ingest-api/api/topology/ai-rule-measurements',
    });

    expect(bundle?.clientId).toBe('vendor-face-ai-prod');
    expect(bundle?.bootstrapToken).toBe('token');
    expect(bundle?.aiRuleMeasurementsIngestEndpoint).toBe(
      '/ingest-api/api/topology/ai-rule-measurements',
    );
    expect(
      buildBootstrapBundleFilename('vendor-face-ai-prod', new Date('2026-08-14T12:00:00Z')),
    ).toBe('vendor-face-ai-prod-bootstrap-bundle-20260814-120000.json');
  });

  it('normalizes wrapped detail payloads without dropping truthful state', () => {
    const detail = normalizeServiceClientDetail({
      data: {
        clientId: 'vendor-face-ai-prod',
        displayName: 'Vendor Face AI Prod',
        requestedPurposes: ['watchlist_sync'],
        onboardingState: 'certificate_active',
        adminStatus: 'active',
        permissionModel: 'Standard runtime permission bundle',
        grantedRuntimePermissions: ['watchlist.sync.read'],
        certificateSummary: {
          status: 'active',
          fingerprint: 'AA:BB',
        },
      },
    });

    expect(detail?.clientId).toBe('vendor-face-ai-prod');
    expect(detail?.displayName).toBe('Vendor Face AI Prod');
    expect(detail?.onboardingState).toBe('certificate_active');
    expect(detail?.permissionModel).toBe('legacy_full_runtime_bundle_v1');
    expect(detail?.certificateSummary?.fingerprint).toBe('AA:BB');
    expect(detail?.grantedRuntimePermissions).toEqual(['watchlist.sync.read']);
    expect(detail?.effectiveRuntimePermissions).toEqual(['watchlist.sync.read']);
  });

  it('blocks scoped bootstrap issuance when no capability is selected', () => {
    expect(
      resolveIssueBootstrapDisabledReason({
        permissionModel: 'scoped_runtime_bundle_v2',
        requestedCapabilities: [],
      }),
    ).toContain('needs at least one selected capability');
  });

  it('falls back to the legacy full bundle when a legacy client has no explicit granted list', () => {
    const detail = normalizeServiceClientDetail({
      data: {
        clientId: 'legacy-client',
        displayName: 'Legacy Client',
        requestedPurposes: [],
        permissionModel: 'legacy_full_runtime_bundle_v1',
      },
    });

    expect(detail?.effectiveRuntimePermissions).toEqual(
      expect.arrayContaining([
        'alerts.ingest.write',
        'recordings.ingest.write',
        'lpr.recognitions.ingest',
        'watchlist.sync.read',
        'topology.sync.read',
        'forensics.callbacks.write',
        'service_identity.cert_rotation.execute',
      ]),
    );
  });

  it('normalizes wrapped watchlist sync payloads', () => {
    const watchlist = normalizeWatchlistSync({
      data: {
        enabled: true,
        webhookUrl: 'https://vendor.example/webhook',
        replayWindowSeconds: 900,
        signingSecretRef: 'env:WATCHLIST_SYNC_SECRET',
      },
    });

    expect(watchlist?.enabled).toBe(true);
    expect(watchlist?.webhookUrl).toBe('https://vendor.example/webhook');
    expect(watchlist?.replayWindowMinutes).toBe(15);
    expect(watchlist?.signingSecretRef).toBe('env:WATCHLIST_SYNC_SECRET');
  });

  it('normalizes topology sync payloads with delivery status fields', () => {
    const topology = normalizeIntegrationSync({
      data: {
        clientId: 'vendor-ai',
        domain: 'topology',
        enabled: true,
        webhookUrl: 'https://vendor.example/topology',
        subscribedEvents: ['topology.camera.upsert'],
        replayWindowSeconds: 600,
        signingSecretRef: 'env:TOPOLOGY_SYNC_SECRET',
        lastDeliveredAt: '2026-06-25T10:00:00.000Z',
        lastError: 'last failure',
      },
    });

    expect(topology?.domain).toBe('topology');
    expect(topology?.enabled).toBe(true);
    expect(topology?.replayWindowMinutes).toBe(10);
    expect(topology?.lastError).toBe('last failure');
  });

  it('normalizes forensics processor payloads using the processor endpoint URL', () => {
    const forensics = normalizeIntegrationSync({
      data: {
        clientId: 'vendor-ai',
        domain: 'forensics',
        enabled: true,
        processorEndpointUrl: 'https://kgfaiservices.veyviz.com/api/forensics/process',
        subscribedEvents: ['forensics.search.requested'],
        replayWindowSeconds: 600,
        signingSecretRef: 'env:FORENSICS_PROCESSOR_WEBHOOK_SECRET',
      },
    });

    expect(forensics?.domain).toBe('forensics');
    expect(forensics?.webhookUrl).toBe('https://kgfaiservices.veyviz.com/api/forensics/process');
    expect(forensics?.processorEndpointUrl).toBe(
      'https://kgfaiservices.veyviz.com/api/forensics/process',
    );
    expect(forensics?.replayWindowMinutes).toBe(10);
  });

  it('normalizes webhook policy status for Settings provider health', () => {
    const policy = normalizeWebhookPolicy({
      data: {
        integrationAllowlistConfigured: true,
        watchlistAllowlistConfigured: false,
        topologyAllowlistConfigured: true,
        dispatcherAllowlistConfigured: true,
        forensicsProcessorEnabled: true,
        forensicsProcessorConfigured: false,
        forensicsProcessorAllowlistConfigured: true,
        forensicsProcessorCallbackConfigured: true,
        integrationAllowedWebhookBaseUrls: ['https://kgfaiservices.veyviz.com'],
        topologyAllowedWebhookBaseUrls: ['https://kgfaiservices.veyviz.com/topology'],
        forensicsAllowedProcessorBaseUrls: ['https://kgfaiservices.veyviz.com/forensics'],
        forensicsProcessorBaseUrl: 'https://kgfaiservices.veyviz.com/forensics/process',
        forensicsProcessorCallbackBaseUrl: 'https://hubingest.veyviz.com',
        forensicsCallbackRouteRef: '/ingest-api/api/forensics/callbacks/search-results',
      },
    });

    expect(policy).toEqual({
      integrationAllowlistConfigured: true,
      watchlistAllowlistConfigured: false,
      topologyAllowlistConfigured: true,
      dispatcherAllowlistConfigured: true,
      forensicsProcessorEnabled: true,
      forensicsProcessorConfigured: false,
      forensicsProcessorAllowlistConfigured: true,
      forensicsProcessorCallbackConfigured: true,
      integrationAllowedWebhookBaseUrls: ['https://kgfaiservices.veyviz.com'],
      watchlistAllowedWebhookBaseUrls: [],
      topologyAllowedWebhookBaseUrls: ['https://kgfaiservices.veyviz.com/topology'],
      forensicsAllowedProcessorBaseUrls: ['https://kgfaiservices.veyviz.com/forensics'],
      forensicsProcessorBaseUrl: 'https://kgfaiservices.veyviz.com/forensics/process',
      forensicsProcessorCallbackBaseUrl: 'https://hubingest.veyviz.com',
      forensicsCallbackRouteRef: '/ingest-api/api/forensics/callbacks/search-results',
    });
  });

  it('normalizes wrapped bootstrap bundle payloads', () => {
    const bundle = normalizeBootstrapBundle({
      data: {
        clientId: 'vendor-face-ai-prod',
        bootstrapToken: 'wrapped-token',
        expiresAt: '2026-08-14T12:00:00Z',
        caCertificatePem: '-----BEGIN CERTIFICATE-----',
        caCertificateFingerprint: 'CC:DD',
        bootstrapEndpoint: '/ingest-bootstrap/api/service-clients/bootstrap-cert',
        rotateEndpoint: '/ingest-api/api/service-clients/rotate-cert',
      },
    });

    expect(bundle?.bootstrapToken).toBe('wrapped-token');
    expect(bundle?.caCertificateFingerprint).toBe('CC:DD');
  });

  it('infers certificate status and valid-until fields from certificate inventory payloads', () => {
    const certificates = normalizeServiceClientCertificates({
      data: [
        {
          serial: 'cert-active',
          fingerprint: 'AA:BB',
          validFrom: '2026-08-14T12:00:00Z',
          validTo: '2099-08-14T12:00:00Z',
        },
        {
          serial: 'cert-revoked',
          fingerprint: 'CC:DD',
          validFrom: '2026-08-14T12:00:00Z',
          validTo: '2099-08-14T12:00:00Z',
          revokedAt: '2026-08-15T12:00:00Z',
        },
      ],
    });

    expect(certificates[0]?.status).toBe('active');
    expect(certificates[0]?.validUntil).toBe('2099-08-14T12:00:00Z');
    expect(certificates[1]?.status).toBe('revoked');
    expect(certificates[1]?.validUntil).toBe('2099-08-14T12:00:00Z');
  });
});
