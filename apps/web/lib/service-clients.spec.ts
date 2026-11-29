import {
  buildBootstrapBundleFilename,
  formatAdminStatus,
  formatPermissionModelLabel,
  formatPurposeCapability,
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
  SERVICE_CLIENT_PURPOSE_OPTIONS,
  type ServiceClientSummary,
} from './service-clients';
import enMessages from '@/i18n/messages/en.json';
import arMessages from '@/i18n/messages/ar.json';

function catalogTranslator(messages: unknown) {
  return (key: string) => {
    let value = messages;
    for (const segment of key.split('.')) {
      value = (value as Record<string, unknown>)[segment];
    }
    if (typeof value !== 'string') throw new Error(`Missing catalog value: ${key}`);
    return value;
  };
}

describe('service-client helpers', () => {
  it('formats onboarding states with truthful labels', () => {
    expect(formatOnboardingState('certificate_active')).toBe('Certificate active');
    expect(formatOnboardingState('bootstrap_issued')).toBe('Bootstrap issued');
    expect(formatOnboardingState('')).toBe('Not onboarded');
    expect(formatOnboardingState('active')).toBe('Active');
    expect(formatOnboardingState('revoked')).toBe('Revoked');
    expect(formatOnboardingState('expired')).toBe('Expired');
  });

  it('localizes explicit onboarding lifecycle states', () => {
    const en = catalogTranslator(enMessages.settings.serviceClients);
    const ar = catalogTranslator(arMessages.settings.serviceClients);

    for (const state of ['not_onboarded', 'bootstrap_issued']) {
      expect(formatOnboardingState(state, en)).toBe(en(`lifecycle.onboarding.${state}`));
      expect(formatOnboardingState(state, ar)).toBe(ar(`lifecycle.onboarding.${state}`));
    }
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

  it('keeps unknown client codes internal while preserving capability identifiers', () => {
    const en = catalogTranslator(enMessages.settings.serviceClients);
    for (const translate of [undefined, en]) {
      expect(formatPermissionModelLabel('vendor_bundle_v9', translate)).toBe('Permission model unavailable');
      for (const state of ['vendor_enrollment_retry', 'certificate_custom_pending', 'constructor', '__proto__']) {
        expect(formatOnboardingState(state, translate)).toBe('Enrollment status unavailable');
      }
      for (const status of ['vendor_runtime_blocked', 'constructor', '__proto__']) {
        expect(formatAdminStatus(status, translate)).toBe('Client status unavailable');
      }
      expect(formatPurposeLabel('vendor_custom_ingest', translate)).toBe('Capability description unavailable');
    }
    expect(formatPurposeCapability('vendor_custom_ingest')).toBe('vendor_custom_ingest');
    expect(resolveServiceClientRequestedCapabilities(['vendor_custom_ingest'])).toEqual(['vendor_custom_ingest']);
  });

  it('localizes capability labels, descriptions, and lifecycle states without changing IDs', () => {
    const en = catalogTranslator(enMessages.settings.serviceClients);
    const ar = catalogTranslator(arMessages.settings.serviceClients);
    const topologySync = SERVICE_CLIENT_PURPOSE_OPTIONS.find(
      (option) => option.value === 'topology_sync',
    );

    expect(topologySync?.capability).toBe('topology.sync.read');
    expect(formatPurposeLabel('topology_sync', en)).toBe('Topology sync');
    expect(formatPurposeLabel('topology_sync', ar)).toBe('مزامنة الطوبولوجيا');
    expect(en(topologySync!.descriptionKey)).toBe(
      'Read topology sync updates for the external runtime.',
    );
    expect(ar(topologySync!.descriptionKey)).toBe('قراءة تحديثات الطوبولوجيا للنظام الخارجي.');
    expect(formatPermissionModelLabel('scoped_runtime_bundle_v2', ar)).toBe(
      'حزمة التشغيل محددة النطاق v2',
    );
    expect(formatOnboardingState('certificate_active', ar)).toBe('الشهادة نشطة');
    expect(formatOnboardingState('active', en)).toBe('Active');
    expect(formatOnboardingState('revoked', en)).toBe('Revoked');
    expect(formatOnboardingState('expired', en)).toBe('Expired');
    expect(formatOnboardingState('active', ar)).toBe('نشطة');
    expect(formatOnboardingState('revoked', ar)).toBe('ملغاة');
    expect(formatOnboardingState('expired', ar)).toBe('منتهية الصلاحية');
    expect(formatAdminStatus('bootstrap_blocked', ar)).toBe('الإعداد محظور');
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
        description: 'Vendor Co · Operations · Active · Certificate active',
      },
    ]);
  });

  it('localizes machine-principal onboarding and admin details', () => {
    const en = catalogTranslator(enMessages.settings.serviceClients);
    const ar = catalogTranslator(arMessages.settings.serviceClients);
    const client: ServiceClientSummary = {
      clientId: 'kgf-ai-vendor',
      displayName: 'KGF AI Vendor',
      adminStatus: 'active',
      onboardingState: 'certificate_active',
      requestedPurposes: [],
      requestedCapabilities: [],
      watchlistSyncEnabled: false,
      grantedRuntimePermissions: [],
      effectiveRuntimePermissions: [],
    };

    expect(buildServiceClientMachinePrincipalOptions([client], en)[0]?.description).toBe(
      'Active · Certificate active',
    );
    expect(buildServiceClientMachinePrincipalOptions([client], ar)[0]?.description).toBe(
      'نشط · الشهادة نشطة',
    );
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
    expect(detail?.aiDelivery).toBeNull();
    expect(detail?.aiDeliveryVersion).toBe(0);
    expect(detail?.aiDeliveryStatus).toEqual({});
  });

  it('retains independent MQTT settings and distinguishes broker acceptance from receipt', () => {
    const aiDelivery = { mode: 'mqtt', enabled: { topology: false, watchlist: true, forensics: true } };
    const at = '2026-11-29T08:00:00Z';
    const detail = normalizeServiceClientDetail({
      data: {
        clientId: 'outbound-ai',
        aiDelivery,
        aiDeliveryVersion: 6,
        aiDeliveryStatus: {
          topology: { state: 'off' },
          watchlist: { state: 'broker_accepted', at },
          forensics: { state: 'mqtt_received', at },
          unknown: { state: 'applied', at },
        },
      },
    });

    expect(detail?.aiDelivery).toEqual(aiDelivery);
    expect(detail?.aiDeliveryVersion).toBe(6);
    expect(detail?.aiDeliveryStatus).toMatchObject({
      topology: { state: 'off' },
      watchlist: { state: 'broker_accepted', at },
      forensics: { state: 'mqtt_received', at },
    });
    expect(detail?.aiDeliveryStatus).not.toHaveProperty('unknown');

    const unconfirmed = normalizeServiceClientDetail({
      clientId: 'outbound-ai',
      aiDelivery,
      aiDeliveryStatus: { watchlist: { state: 'delivered' }, forensics: { state: 'blocked', reason: 'Assignment unavailable' } },
    });
    expect(unconfirmed?.aiDeliveryVersion).toBeNull();
    expect(unconfirmed?.aiDeliveryStatus.watchlist).toBeUndefined();
    expect(unconfirmed?.aiDeliveryStatus.forensics?.reason).toBe('Assignment unavailable');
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
    expect(detail?.effectiveRuntimePermissions).not.toContain('ai.jobs.execute');
    expect(resolveServiceClientRequestedCapabilities(['ai_jobs'])).toEqual(['ai.jobs.execute']);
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
