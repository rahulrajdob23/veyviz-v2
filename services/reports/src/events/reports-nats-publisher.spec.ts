import { Test } from '@nestjs/testing';
import {
  REPORTS_NATS_APPROVED_SUBJECTS,
  ReportsNatsPublisher,
  buildReportsNatsEnvelope,
  buildReportsNatsSubject,
  buildCoreNatsConnectOptions,
  createReportsNatsTenantContextFromAuthenticatedTenant,
  resolveReportsNatsPublisherConfig,
  type ReportsNatsEventType,
  type ReportsNatsTenantContext,
} from './reports-nats-publisher';

describe('reports Core NATS publisher', () => {
  const tenantContext = createReportsNatsTenantContextFromAuthenticatedTenant('tenant-1');

  it('builds the approved report-generated subject only from authenticated tenant context', () => {
    expect(
      buildReportsNatsSubject({
        tenantContext,
        eventType: 'report-generated',
      }),
    ).toBe('qa.tenant.tenant-1.reports.report-generated.v1');
    expect(REPORTS_NATS_APPROVED_SUBJECTS).toContain(
      'qa.tenant.<tenantId>.reports.report-generated.v1',
    );
  });

  it('builds the approved report-failed subject only from authenticated tenant context', () => {
    expect(
      buildReportsNatsSubject({
        tenantContext,
        eventType: 'report-failed',
      }),
    ).toBe('qa.tenant.tenant-1.reports.report-failed.v1');
    expect(REPORTS_NATS_APPROVED_SUBJECTS).toContain(
      'qa.tenant.<tenantId>.reports.report-failed.v1',
    );
  });

  it('rejects tenant partitions that do not come from authenticated tenant context', () => {
    expect(() =>
      buildReportsNatsSubject({
        tenantContext: {
          tenantId: 'tenant-1',
          source: 'event-payload',
        } as unknown as ReportsNatsTenantContext,
        eventType: 'report-generated',
      }),
    ).toThrow('authenticated tenant context');
  });

  it('rejects unapproved subjects and event types', () => {
    expect(() =>
      buildReportsNatsSubject({
        tenantContext,
        eventType: 'report-uploaded' as unknown as ReportsNatsEventType,
      }),
    ).toThrow('not approved');
  });

  it('builds the tenant-safe Phase 6K event envelope', () => {
    const envelope = buildReportsNatsEnvelope({
      tenantContext,
      eventType: 'report-generated',
      correlationId: 'report-run-1',
      occurredAt: '2026-06-06T00:00:00.000Z',
      metadata: {
        reportRunId: 'report-run-1',
        site: 'all',
        status: 'generated',
        emailRequested: true,
      },
    });

    expect(envelope).toMatchObject({
      eventType: 'report-generated',
      eventVersion: 'v1',
      tenantId: 'tenant-1',
      sourceService: 'reports',
      occurredAt: '2026-06-06T00:00:00.000Z',
      correlationId: 'report-run-1',
      schemaVersion: 'phase-6k-reports-core-nats-v1',
      metadata: {
        reportRunId: 'report-run-1',
        site: 'all',
        status: 'generated',
        emailRequested: true,
      },
    });
    expect(envelope.eventId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('rejects forbidden fields from event metadata', () => {
    for (const forbiddenKey of [
      'tenantPayload',
      'jwt',
      'authorization',
      'serviceCredential',
      'mongoUri',
      'redisUrl',
      'privateKey',
      'cameraStreamCredential',
      'rtspCredential',
      'signedUrl',
      'rawReportContents',
      'rawMediaPayload',
    ]) {
      expect(() =>
        buildReportsNatsEnvelope({
          tenantContext,
          eventType: 'report-failed',
          correlationId: 'report-run-1',
          metadata: { [forbiddenKey]: 'redacted' },
        }),
      ).toThrow('forbidden');
    }
  });

  it('stays disabled unless QA and tenant-safe flags are explicit', () => {
    expect(resolveReportsNatsPublisherConfig({}).enabled).toBe(false);
    expect(
      resolveReportsNatsPublisherConfig({
        REPORTS_NATS_PUBLISH_ENABLED: 'true',
        REPORTS_NATS_TENANT_SAFE: 'true',
        REPORTS_NATS_ENVIRONMENT: 'production',
        REPORTS_NATS_SERVERS: 'nats://nats.qa.svc:4222',
      }).enabled,
    ).toBe(false);
    expect(
      resolveReportsNatsPublisherConfig({
        REPORTS_NATS_PUBLISH_ENABLED: 'true',
        REPORTS_NATS_TENANT_SAFE: 'true',
        REPORTS_NATS_ENVIRONMENT: 'qa',
        REPORTS_NATS_SERVERS: 'nats://nats.qa.svc:4222',
      }).enabled,
    ).toBe(true);
  });

  it('does not connect or publish when disabled by default', async () => {
    const publisher = new ReportsNatsPublisher();
    await expect(
      publisher.publish(
        {
          tenantContext,
          eventType: 'report-generated',
          correlationId: 'report-run-1',
        },
        {},
      ),
    ).resolves.toEqual({ published: false, reason: 'disabled' });
  });

  it('splits credential-bearing Core NATS server URLs into explicit auth options', () => {
    expect(
      buildCoreNatsConnectOptions(
        'nats://reports_publisher:example-pass@qa-core-nats-reports.veyviz-qa.svc.cluster.local:4222',
      ),
    ).toEqual({
      servers: 'nats://qa-core-nats-reports.veyviz-qa.svc.cluster.local:4222',
      user: 'reports_publisher',
      pass: 'example-pass',
    });
  });

  it('can be instantiated by Nest without an Object env dependency', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [ReportsNatsPublisher],
    }).compile();

    const publisher = moduleRef.get(ReportsNatsPublisher);
    expect(publisher).toBeInstanceOf(ReportsNatsPublisher);
    expect(publisher.isEnabled({})).toBe(false);
    await moduleRef.close();
  });

  it('keeps JetStream, consumers, CQRS, sagas, and read models outside the source API', () => {
    const source = JSON.stringify({
      approvedSubjects: REPORTS_NATS_APPROVED_SUBJECTS,
      publicMethods: Object.getOwnPropertyNames(ReportsNatsPublisher.prototype),
    });
    expect(source).not.toMatch(
      /jetstream|stream|consumer|subscribe|requestReply|cqrs|saga|readModel/i,
    );
  });
});
