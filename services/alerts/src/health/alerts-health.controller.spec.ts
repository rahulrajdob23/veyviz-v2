import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
} from '@veyviz/contracts';
import { AlertsHealthController } from './alerts-health.controller';

describe('AlertsHealthController', () => {
  const ORIGINAL_ENV = process.env;
  const dispatcherHealth = {
    readDispatcherHealth: jest.fn().mockResolvedValue({
      statusCounts: {
        pending: 2,
        claimed: 1,
        published: 5,
        failed: 0,
      },
      duePendingCount: 1,
    }),
    runSyntheticDispatcherProof: jest.fn().mockResolvedValue({
      status: 'pass',
      eventIdHash: '0123456789abcdef',
      aggregateIdHash: 'fedcba9876543210',
      createdCount: 1,
      claimedCount: 1,
      publishedCount: 1,
      cleanedCount: 1,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    }),
    runLiveDispatcherProof: jest.fn(),
    runReplayFailedProof: jest.fn(),
  };
  const connected = () =>
    new AlertsHealthController(
      { readyState: 1 } as never,
      dispatcherHealth as never,
    );
  const disconnected = () =>
    new AlertsHealthController({ readyState: 0 } as never);

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...ORIGINAL_ENV };
    for (const key of [
      'ALERTS_TWILIO_ENABLED',
      'TWILIO_ACCOUNT_SID',
      'TWILIO_AUTH_TOKEN',
      'TWILIO_AUTH_TOKEN_FILE',
      'TWILIO_WHATSAPP_FROM',
      'ALERTS_EMAIL_ENABLED',
      'ALERTS_EMAIL_FROM',
      'SMTP_HOST',
      'SMTP_FROM',
      'SMTP_USER',
      'SMTP_USERNAME',
      'SMTP_PASS',
      'SMTP_PASS_FILE',
      'SMTP_PASSWORD',
      'SMTP_PASSWORD_FILE',
      'ALERTS_NOTIFICATION_NO_SEND_ENABLED',
      'ALERTS_NOTIFICATION_PROVIDER_MODE',
      'MOBILE_PUSH_ENABLED',
      'GCS_ALERTS_BUCKET',
      'GCS_PROJECT_ID',
      'GOOGLE_CLOUD_PROJECT',
      'WORKLOAD_IDENTITY_REQUIRED',
      'GOOGLE_APPLICATION_CREDENTIALS',
      'GOOGLE_APPLICATION_CREDENTIALS_FILE',
      'INTERNAL_SERVICE_TOKEN',
      'INTERNAL_SERVICE_TOKEN_FILE',
      'WATCHLIST_SERVICE_HOST',
      'WATCHLIST_SERVICE_PORT',
      'WATCHLIST_REDIS_URL',
      'WATCHLIST_REDIS_URL_FILE',
      'REDIS_URL',
      'REDIS_URL_FILE',
      'ALERTS_WEBSOCKET_GATEWAY_PROOF_CARRIED_FORWARD',
      'ALERTS_WEBSOCKET_ROUTE_OWNERSHIP_PROVEN',
      'ALERTS_SYNTHETIC_DISPATCHER_PROOF_ENABLED',
      'ALERTS_WORKFLOW_DISPATCHER_PROOF_ENABLED',
      'ALERTS_WORKFLOW_REPLAY_FAILED_PROOF_ENABLED',
    ]) {
      delete process.env[key];
    }
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('returns tenant-safe liveness without tenant data', () => {
    const response = disconnected().live();

    expect(response).toMatchObject({
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'alerts',
      kind: 'live',
      status: 'pass',
      tenantSafety: {
        probeMode: 'none',
        tenantDataExposed: false,
        tenantAuthorizationBypassed: false,
        crossTenantVisibilityClaimed: false,
      },
      externalContractSafety: {
        externalContractsChanged: false,
        serviceClientSecretsExposed: false,
        redisCredentialsExposed: false,
        mtlsMaterialExposed: false,
        internalTokensExposed: false,
      },
    });
    expect(JSON.stringify(response)).not.toContain(['tenant', 'Id'].join(''));
  });

  it('passes ready when Mongoose metadata reports connected', () => {
    const response = connected().ready();

    expect(response.kind).toBe('ready');
    expect(response.status).toBe('pass');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.mongoose',
          status: 'pass',
          reasonCode: 'mongoose-connected',
        }),
      ]),
    );
  });

  it('fails ready when Mongoose is disconnected', () => {
    const response = disconnected().ready();

    expect(response.kind).toBe('ready');
    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.mongoose',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'mongoose-not-connected',
          metadata: {
            dependency: 'mongoose',
            mode: 'metadata-only',
          },
        }),
      ]),
    );
  });

  it('marks deep dependency verification pending instead of unproven pass', () => {
    const response = connected().deep();

    expect(response.kind).toBe('deep');
    expect(response.status).toBe('warn');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.notification.deep',
          status: 'warn',
          criticality: 'optional',
          reasonCode: 'alerts-notification-provider-proof-missing',
        }),
      ]),
    );
  });

  it('reports Phase 10A remediation readiness gaps as metadata-only checks', () => {
    const response = connected().deep();

    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.redis-fanout.deep',
          status: 'warn',
          criticality: 'required',
          reasonCode: 'alerts-redis-fanout-config-missing',
          metadata: expect.objectContaining({
            dependency: 'redis-fanout',
            mode: 'metadata-only',
          }),
        }),
        expect.objectContaining({
          name: 'alerts.websocket-route.deep',
          status: 'warn',
          criticality: 'required',
          reasonCode: 'alerts-websocket-route-ownership-requires-gateway-proof',
        }),
        expect.objectContaining({
          name: 'alerts.media-signing.deep',
          status: 'warn',
          criticality: 'optional',
          reasonCode: 'alerts-private-media-signing-proof-missing',
        }),
        expect.objectContaining({
          name: 'alerts.watchlist-side-effect.deep',
          status: 'warn',
          criticality: 'optional',
          reasonCode: 'alerts-watchlist-side-effect-proof-missing',
        }),
      ]),
    );
    expect(response.externalContractSafety).toMatchObject({
      serviceClientSecretsExposed: false,
      redisCredentialsExposed: false,
      mtlsMaterialExposed: false,
      internalTokensExposed: false,
    });
    const serialized = JSON.stringify(response);
    expect(serialized).not.toMatch(
      /redis:\/\/|rediss:\/\/|BEGIN PRIVATE KEY|password=|token=/i,
    );
    expect(serialized).not.toContain(['Bearer', ''].join(' '));
  });

  it('keeps partial notification, media, and watchlist metadata as warn', () => {
    process.env.ALERTS_TWILIO_ENABLED = 'true';
    process.env.GCS_ALERTS_BUCKET = 'alerts-bucket';
    process.env.INTERNAL_SERVICE_TOKEN_FILE =
      '/run/secrets/veyviz/internal-token';
    process.env.WATCHLIST_SERVICE_HOST = 'watchlist-service';

    const response = connected().deep();

    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.notification.deep',
          status: 'warn',
          reasonCode: 'alerts-notification-provider-proof-missing',
        }),
        expect.objectContaining({
          name: 'alerts.media-signing.deep',
          status: 'warn',
          reasonCode: 'alerts-private-media-signing-proof-missing',
        }),
        expect.objectContaining({
          name: 'alerts.watchlist-side-effect.deep',
          status: 'warn',
          reasonCode: 'alerts-watchlist-side-effect-proof-missing',
        }),
      ]),
    );
  });

  it('passes readiness hooks when complete metadata-only provider signals exist', () => {
    process.env.WATCHLIST_REDIS_URL_FILE =
      '/run/secrets/veyviz/WATCHLIST_REDIS_URL';
    process.env.ALERTS_NOTIFICATION_NO_SEND_ENABLED = 'true';
    process.env.ALERTS_NOTIFICATION_PROVIDER_MODE = 'no-send';
    process.env.GCS_ALERTS_BUCKET = 'alerts-bucket';
    process.env.GOOGLE_CLOUD_PROJECT = 'qa-project';
    process.env.WORKLOAD_IDENTITY_REQUIRED = 'true';
    process.env.INTERNAL_SERVICE_TOKEN_FILE =
      '/run/secrets/veyviz/internal-token';
    process.env.WATCHLIST_SERVICE_HOST = 'watchlist-service';
    process.env.WATCHLIST_SERVICE_PORT = '7001';
    process.env.ALERTS_WEBSOCKET_GATEWAY_PROOF_CARRIED_FORWARD = 'true';

    const response = connected().deep();

    expect(response.status).toBe('pass');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.deep-compatibility',
          status: 'pass',
          reasonCode: 'alerts-deep-warnings-classified',
        }),
        expect.objectContaining({
          name: 'alerts.redis-fanout.deep',
          status: 'pass',
          reasonCode: 'alerts-redis-fanout-config-present',
        }),
        expect.objectContaining({
          name: 'alerts.notification.deep',
          status: 'pass',
          reasonCode: 'alerts-notification-provider-config-present',
        }),
        expect.objectContaining({
          name: 'alerts.media-signing.deep',
          status: 'pass',
          reasonCode: 'alerts-private-media-config-present',
        }),
        expect.objectContaining({
          name: 'alerts.watchlist-side-effect.deep',
          status: 'pass',
          reasonCode: 'alerts-watchlist-side-effect-config-present',
        }),
        expect.objectContaining({
          name: 'alerts.websocket-route.deep',
          status: 'pass',
          reasonCode: 'alerts-websocket-route-ownership-proof-carried-forward',
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toMatch(
      new RegExp(
        `${['redis', '//'].join(':')}|${['rediss', '//'].join(':')}|BEGIN PRIVATE KEY|password=|token=|${['Bearer', ''].join(' ')}`,
        'i',
      ),
    );
  });

  it('does not claim Expo push readiness after registration ownership leaves Alerts', () => {
    process.env.WATCHLIST_REDIS_URL_FILE =
      '/run/secrets/veyviz/WATCHLIST_REDIS_URL';
    process.env.MOBILE_PUSH_ENABLED = 'true';
    process.env.ALERTS_NOTIFICATION_PROVIDER_MODE = 'expo';
    process.env.GCS_ALERTS_BUCKET = 'alerts-bucket';
    process.env.GOOGLE_CLOUD_PROJECT = 'qa-project';
    process.env.WORKLOAD_IDENTITY_REQUIRED = 'true';
    process.env.INTERNAL_SERVICE_TOKEN_FILE =
      '/run/secrets/veyviz/internal-token';
    process.env.WATCHLIST_SERVICE_HOST = 'watchlist-service';
    process.env.WATCHLIST_SERVICE_PORT = '7001';
    process.env.ALERTS_WEBSOCKET_GATEWAY_PROOF_CARRIED_FORWARD = 'true';

    const response = connected().deep();

    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.notification.deep',
          status: 'warn',
          reasonCode: 'alerts-notification-provider-proof-missing',
        }),
      ]),
    );
  });

  it('declares canonical TCP health commands', () => {
    expect(AlertsHealthController.healthCommands).toEqual([
      HEALTH_LIVE_COMMAND,
      HEALTH_READY_COMMAND,
      HEALTH_DEEP_COMMAND,
    ]);
  });

  it('exposes read-only dispatcher health without tenant data or payloads', async () => {
    const response = await connected().dispatcherHealth();

    expect(dispatcherHealth.readDispatcherHealth).toHaveBeenCalledTimes(1);
    expect(response.status).toBe('pass');
    expect(response.tenantSafety).toMatchObject({
      probeMode: 'metadata-only',
      tenantDataExposed: false,
      tenantAuthorizationBypassed: false,
    });
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.outbox.dispatcher.readiness',
          status: 'pass',
          reasonCode: 'alerts-outbox-dispatcher-read-only-summary-available',
          metadata: expect.objectContaining({
            dependency: 'alerts_workflow_outbox',
            mode: 'metadata-only',
            provider: 'mongodb-read-only-counts',
            version: 'pending=2;claimed=1;published=5;failed=0;duePending=1',
          }),
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toMatch(
      /tenantId|"payload"|Bearer |mongodb:\/\/|redis:\/\//i,
    );
  });

  it('keeps synthetic dispatcher proof disabled unless explicitly enabled', async () => {
    const response = await connected().syntheticDispatcherProof();

    expect(dispatcherHealth.runSyntheticDispatcherProof).not.toHaveBeenCalled();
    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.outbox.dispatcher.synthetic-proof',
          status: 'fail',
          reasonCode: 'alerts-outbox-synthetic-proof-disabled',
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toMatch(
      /payload|tenantId|Bearer |mongodb:\/\/|redis:\/\//i,
    );
  });

  it('exposes gated synthetic dispatcher claim-publish proof without payloads', async () => {
    process.env.ALERTS_SYNTHETIC_DISPATCHER_PROOF_ENABLED = 'true';

    const response = await connected().syntheticDispatcherProof();

    expect(dispatcherHealth.runSyntheticDispatcherProof).toHaveBeenCalledTimes(
      1,
    );
    expect(response.status).toBe('pass');
    expect(response.tenantSafety).toMatchObject({
      probeMode: 'metadata-only',
      tenantDataExposed: false,
      tenantAuthorizationBypassed: false,
    });
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.outbox.dispatcher.synthetic-proof',
          status: 'pass',
          reasonCode: 'alerts-outbox-synthetic-claim-publish-proof-passed',
          metadata: expect.objectContaining({
            dependency: 'alerts_workflow_outbox',
            mode: 'metadata-only',
            provider: 'mongodb-synthetic-metadata-event',
            version:
              'created=1;claimed=1;published=1;cleaned=1;event=0123456789abcdef',
          }),
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toMatch(
      /payload|tenantId|fedcba9876543210|Bearer |mongodb:\/\/|redis:\/\//i,
    );
  });

  it('keeps live dispatcher run-once proof disabled unless explicitly enabled', async () => {
    dispatcherHealth.runLiveDispatcherProof = jest.fn();

    const response = await connected().liveDispatcherRunOnceProof();

    expect(dispatcherHealth.runLiveDispatcherProof).not.toHaveBeenCalled();
    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.outbox.dispatcher.run-once',
          status: 'fail',
          reasonCode: 'alerts-outbox-dispatcher-run-once-proof-disabled',
        }),
      ]),
    );
  });

  it('exposes gated live dispatcher run-once proof without payloads', async () => {
    process.env.ALERTS_WORKFLOW_DISPATCHER_PROOF_ENABLED = 'true';
    dispatcherHealth.runLiveDispatcherProof = jest.fn().mockResolvedValue({
      status: 'pass',
      claimedCount: 2,
      publishedCount: 2,
      failedCount: 0,
      replayedCount: 0,
      eventIdHashes: ['0123456789abcdef', 'fedcba9876543210'],
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    });

    const response = await connected().liveDispatcherRunOnceProof();

    expect(dispatcherHealth.runLiveDispatcherProof).toHaveBeenCalledWith({
      limit: 25,
    });
    expect(response.status).toBe('pass');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.outbox.dispatcher.run-once',
          status: 'pass',
          reasonCode: 'alerts-outbox-dispatcher-run-once-proof-passed',
          metadata: expect.objectContaining({
            dependency: 'alerts_workflow_outbox',
            mode: 'metadata-only',
            provider: 'mongodb-real-outbox-run-once',
            version:
              'claimed=2;published=2;failed=0;events=0123456789abcdef,fedcba9876543210',
          }),
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toMatch(
      /tenantId|"payload"|Bearer |mongodb:\/\/|redis:\/\//i,
    );
  });

  it('exposes gated replay-failed proof without payloads', async () => {
    process.env.ALERTS_WORKFLOW_REPLAY_FAILED_PROOF_ENABLED = 'true';
    process.env.PHASE12K_PROOF_TENANT_ID = 'tenant-a';
    dispatcherHealth.runReplayFailedProof = jest.fn().mockResolvedValue({
      status: 'pass',
      replayedCount: 3,
      tenantHash: '0123456789abcdef',
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    });

    const response = await connected().replayFailedProof();

    expect(dispatcherHealth.runReplayFailedProof).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
    });
    expect(response.status).toBe('pass');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'alerts.outbox.replay-failed',
          status: 'pass',
          reasonCode: 'alerts-outbox-replay-failed-proof-passed',
          metadata: expect.objectContaining({
            dependency: 'alerts_workflow_outbox',
            mode: 'metadata-only',
            provider: 'mongodb-real-outbox-replay-failed',
            version: 'replayed=3;tenant=0123456789abcdef',
          }),
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toMatch(
      /tenant-a|tenantId|"payload"|Bearer |mongodb:\/\//i,
    );
  });
});
