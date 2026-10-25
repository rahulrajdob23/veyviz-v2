import { ConfigService } from '@nestjs/config';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createConnection } from 'mongoose';
import { NotificationService } from '../notification.service';
import { DeliveryOutboxService } from './delivery-outbox.service';
import { DeliveryJobEntity, DeliveryJobSchema } from '../models/delivery-job.model';
import { DeliveryAttemptEntity, DeliveryAttemptSchema } from '../models/delivery-attempt.model';
import type { AlertDeliveryProviderAdapter } from '../models/delivery-provider';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;

(uri ? it : it.skip)('AR-READ exact multi-source delivery history preserves tenant/domain isolation and legacy reads in Mongo', async () => {
  const connection = await createConnection(uri!, { dbName: `alerts_delivery_read_${randomUUID().replaceAll('-', '')}` }).asPromise();
  const jobs = connection.model(DeliveryJobEntity.name, DeliveryJobSchema);
  const attempts = connection.model(DeliveryAttemptEntity.name, DeliveryAttemptSchema);
  const outbox = new DeliveryOutboxService(jobs, attempts);
  try {
    await Promise.all([jobs.init(), attempts.init()]);
    const now = new Date();
    const base = {
      tenantId: 'reader-tenant', sourceDomain: 'alerts' as const, sourceId: 'open-event',
      recipientHash: `sha256:${'a'.repeat(64)}`, recipientMasked: 'o***s@example.test',
      recipientResolvedAt: now, recipientLabel: 'Synthetic reader fixture',
      channel: 'email' as const, provider: 'smtp' as const, status: 'queued' as const,
      attemptCount: 0, maxAttempts: 3, payload: { synthetic: true },
      expiresAt: new Date(now.getTime() + 86_400_000),
    };
    const selected = await jobs.create((['queued', 'sending', 'sent', 'failed', 'retry_scheduled', 'retry_dead'] as const)
      .flatMap(status => (['email', 'whatsapp'] as const).map(channel => ({
        ...base, status, channel, provider: channel === 'email' ? 'smtp' as const : 'meta' as const,
        sourceId: channel === 'email' ? 'open-event' : '_Event-2', idempotencyKey: randomUUID(),
        ...(status === 'sent' ? { providerAcceptanceState: 'accepted', providerMessageId: `receipt-${channel}` } : {}),
      }))));
    await jobs.create([
      { ...base, tenantId: 'other-tenant', idempotencyKey: randomUUID() },
      { ...base, sourceDomain: 'reports', idempotencyKey: randomUUID() },
      { ...base, sourceId: 'unrelated-event', idempotencyKey: randomUUID() },
      { ...base, sourceId: '_event-2', idempotencyKey: randomUUID() },
    ]);
    const scope = { tenantId: 'reader-tenant', sourceDomain: 'alerts' as const };
    const history = await outbox.listForTenant({ ...scope, sourceIds: ['open-event', '_Event-2', 'open-event'] });
    expect(new Set(history.map(row => row.id))).toEqual(new Set(selected.map(row => String(row._id))));
    expect(history).toHaveLength(12);
    expect(new Set(history.map(row => row.status))).toEqual(new Set(['queued', 'sending', 'sent', 'failed', 'retry_scheduled', 'retry_dead']));
    expect(new Set(history.map(row => row.channel))).toEqual(new Set(['email', 'whatsapp']));
    expect(history.every(row => row.tenantId === 'reader-tenant' && row.sourceDomain === 'alerts')).toBe(true);
    expect(JSON.stringify(history)).not.toContain('synthetic');
    expect(await outbox.listForTenant({ ...scope, sourceIds: [] })).toEqual([]);
    const filtered = await outbox.listForTenant({ ...scope, sourceIds: ['open-event', '_Event-2'],
      status: 'sent', channel: 'whatsapp', provider: 'meta' });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]).toMatchObject({ sourceId: '_Event-2', state: 'submitted' });
    const single = await outbox.listForTenant({ ...scope, sourceId: 'open-event' });
    expect(single).toHaveLength(6);
    expect(single.every(row => row.sourceId === 'open-event')).toBe(true);
    expect(await outbox.listForTenant({ tenantId: 'reader-tenant' })).toHaveLength(15);
  } finally {
    outbox.onModuleDestroy();
    await connection.close();
  }
}, 20000);

(uri ? it : it.skip).each([
  ['lost response', 0, true], ['malformed success', 200, true], ['missing receipt', 200, true],
  ['rate limit', 429, false], ['provider unavailable', 503, false],
] as const)('N02/N03 real receiver %s keeps acceptance and retry truthful', async (scenario, firstStatus, ambiguous) => {
  let physicalRequests = 0;
  const server = createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      physicalRequests += 1;
      if (physicalRequests === 1) {
        if (firstStatus === 0) return request.socket.destroy();
        response.statusCode = firstStatus;
        response.setHeader('content-type', 'application/json');
        response.end(scenario === 'missing receipt' ? '{}' : '{');
        return;
      }
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ id: 'local-accepted-message' }));
    });
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address() as { port: number };
  const dbName = `workflow_notification_${randomUUID().replaceAll('-', '')}`;
  const connection = await createConnection(uri!, { dbName }).asPromise();
  const jobs = connection.model(DeliveryJobEntity.name, DeliveryJobSchema);
  const attempts = connection.model(DeliveryAttemptEntity.name, DeliveryAttemptSchema);
  await Promise.all([jobs.init(), attempts.init()]);
  const outbox = new DeliveryOutboxService(jobs, attempts);
  try {
    const notification = new NotificationService(new ConfigService({
      ALERTS_WHATSAPP_PROVIDER: 'aisensy', ALERTS_EMAIL_ENABLED: 'false',
      AISENSY_DRY_RUN: 'false', AISENSY_API_CAMPAIGN_KEY: 'local-synthetic-key',
      AISENSY_API_BASE_URL: `http://127.0.0.1:${address.port}`, AISENSY_REQUEST_TIMEOUT_MS: '1000',
    }));
    const adapter = (notification as unknown as {
      createAisensyWhatsappAdapter(): AlertDeliveryProviderAdapter;
    }).createAisensyWhatsappAdapter();
    const input = { tenantId: `fixture-${randomUUID()}`, sourceDomain: 'alerts' as const,
      sourceId: `event-${randomUUID()}`, recipient: '+10000000000', channel: 'whatsapp' as const,
      provider: 'aisensy' as const, idempotencyKey: randomUUID(),
      payload: { destination: '10000000000', campaignName: 'local-fixture', attributes: {}, templateParams: [] } };
    await Promise.all([outbox.enqueueAndSend(input, adapter), outbox.enqueueAndSend(input, adapter)]);
    let row;
    for (let i = 0; i < 100; i += 1) {
      row = await jobs.findOne({ tenantId: input.tenantId }).lean();
      if (row && row.status !== 'queued' && row.status !== 'sending') break;
      await new Promise(done => setTimeout(done, 25));
    }
    expect(row).toBeTruthy();
    const afterFirst = row!;
    for (let i = 0; i < 100 && (outbox as unknown as { draining: boolean }).draining; i += 1)
      await new Promise(done => setTimeout(done, 25));
    await outbox.processDueJobs(new Date(new Date(afterFirst.retryAfter ?? Date.now()).getTime() + 60_000));
    row = await jobs.findOne({ tenantId: input.tenantId }).lean();
    const evidence = { layer: 'actual NotificationService HTTP adapter + DeliveryOutboxService + real Mongo; loopback receiver only',
      dbName, physicalRequests, jobs: await jobs.countDocuments({ tenantId: input.tenantId }),
      attempts: await attempts.countDocuments({ tenantId: input.tenantId }),
      firstStatus: afterFirst.status, firstAcceptance: afterFirst.providerAcceptanceState,
      finalStatus: row?.status, finalAcceptance: row?.providerAcceptanceState };
    writeFileSync(resolve(`../../artifacts/workflow-recovery-20261001/execution/baseline/notification-${scenario.replaceAll(' ', '-')}.json`), JSON.stringify(evidence, null, 2));
    expect(evidence.jobs).toBe(1);
    expect(physicalRequests).toBe(ambiguous ? 1 : 2);
    expect(row?.providerAcceptanceState).toBe(ambiguous ? 'indeterminate' : 'accepted');
    expect((await outbox.listForTenant({ tenantId: input.tenantId }))[0].state).toBe(ambiguous ? 'unknown' : 'submitted');
    if (ambiguous) {
      expect((await attempts.findOne({ tenantId: input.tenantId }).lean())?.providerAcceptanceState).toBe('indeterminate');
      await outbox.retryForTenant({ tenantId: input.tenantId });
      await expect(outbox.resendForTenant({ tenantId: input.tenantId, deliveryJobId: String(row!._id) }, adapter)).rejects.toThrow();
      await outbox.processDueJobs(new Date(Date.now() + 120_000));
      expect(physicalRequests).toBe(1);
    }
  } finally {
    outbox.onModuleDestroy();
    for (let i = 0; i < 100; i += 1) {
      const state = outbox as unknown as { draining: boolean; drainRequested: boolean };
      if (!state.draining && !state.drainRequested) break;
      await new Promise(done => setTimeout(done, 25));
    }
    await connection.close();
    server.closeAllConnections();
    await new Promise<void>(done => server.close(() => done()));
  }
}, 20000);

(uri ? it : it.skip)('N02 actual SMTP lost final acknowledgment remains unknown without a second DATA', async () => {
  let acceptedMessages = 0;
  const sockets = new Set<import('node:net').Socket>();
  const server = createTcpServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.write('220 localhost fixture\r\n');
    let buffer = '', dataMode = false;
    socket.on('data', chunk => {
      buffer += chunk.toString();
      if (dataMode) {
        if (buffer.includes('\r\n.\r\n')) { acceptedMessages += 1; socket.destroy(); }
        return;
      }
      let index;
      while ((index = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (line.startsWith('EHLO')) socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
        else if (line.startsWith('AUTH PLAIN')) socket.write('235 authenticated\r\n');
        else if (line === 'DATA') { dataMode = true; socket.write('354 continue\r\n'); break; }
        else socket.write('250 accepted\r\n');
      }
    });
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address() as { port: number };
  const connection = await createConnection(uri!, { dbName: `workflow_smtp_${randomUUID().replaceAll('-', '')}` }).asPromise();
  const jobs = connection.model(DeliveryJobEntity.name, DeliveryJobSchema);
  const attempts = connection.model(DeliveryAttemptEntity.name, DeliveryAttemptSchema);
  await Promise.all([jobs.init(), attempts.init()]);
  const outbox = new DeliveryOutboxService(jobs, attempts);
  try {
    const notification = new NotificationService(new ConfigService({
      ALERTS_WHATSAPP_PROVIDER: 'disabled', ALERTS_EMAIL_ENABLED: 'true',
      SMTP_HOST: '127.0.0.1', SMTP_PORT: String(address.port), SMTP_SECURE: 'false',
      SMTP_USER: 'local-fixture', SMTP_PASS: 'local-fixture', SMTP_FROM: 'fixture@example.test',
    }));
    const adapter = (notification as unknown as { createEmailAdapter(): AlertDeliveryProviderAdapter }).createEmailAdapter();
    const tenantId = `smtp-${randomUUID()}`;
    await outbox.enqueueAndSend({ tenantId, sourceDomain: 'alerts', sourceId: randomUUID(),
      recipient: 'sink@example.test', channel: 'email', provider: 'smtp', idempotencyKey: randomUUID(),
      payload: { to: 'sink@example.test', subject: 'Synthetic local fixture', text: 'Synthetic only' } }, adapter);
    let row;
    for (let i = 0; i < 200; i += 1) {
      row = await jobs.findOne({ tenantId }).lean();
      if (row?.status === 'retry_dead') break;
      await new Promise(done => setTimeout(done, 25));
    }
    expect(acceptedMessages).toBe(1);
    expect(row?.providerAcceptanceState).toBe('indeterminate');
    expect((await outbox.listForTenant({ tenantId }))[0].state).toBe('unknown');
    await outbox.processDueJobs(new Date(Date.now() + 120000));
    expect(acceptedMessages).toBe(1);
  } finally {
    outbox.onModuleDestroy();
    for (const socket of sockets) socket.destroy();
    await new Promise<void>(done => server.close(() => done()));
    await connection.close();
  }
}, 20000);
