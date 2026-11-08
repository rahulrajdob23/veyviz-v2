import type { Model } from 'mongoose';
import type { ArgumentsHost } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { HttpRpcExceptionFilter } from '../http-rpc-exception.filter';
import { AlertsTriageService } from './alerts-triage.service';
import { AlertIncidentEntity } from '../models/alert-incident.model';
import { AlertTriageGenerationEntity, AlertTriageReceiptEntity } from '../models/alert-triage.model';
import { AlertsWorkflowOutboxEntity } from '../workflow/alerts-outbox.store';
import { AlertsWorkspaceStore } from './alerts-workspace.store';

const command = { tenantId: 'tenant-a', actorId: 'operator-a', allowedCameraIds: ['cam-a'],
  incidentId: 'incident-a', targetStatus: 'resolved' as const, expectedVersion: 0, idempotencyKey: 'resolve-once' };

function query(value: unknown) {
  return { session: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(value) };
}

function fixture(incident: unknown = { id: 'incident-a', tenantId: 'tenant-a', cameraId: 'cam-a', status: 'active', ruleId: 'rule-a' }) {
  const session = { startTransaction: jest.fn(), commitTransaction: jest.fn().mockResolvedValue(undefined),
    abortTransaction: jest.fn().mockResolvedValue(undefined), inTransaction: jest.fn(() => true), endSession: jest.fn() };
  const db = { startSession: jest.fn().mockResolvedValue(session) };
  const incidents = { db, findOne: jest.fn(() => query(incident)), updateOne: jest.fn(() => query({ modifiedCount: 1 })) };
  const receipts = { db, findOne: jest.fn(() => query(null)), create: jest.fn().mockResolvedValue([]) };
  const generations = { db, findOne: jest.fn(() => query({ generation: 1 })), findOneAndUpdate: jest.fn(() => query({ generation: 1 })) };
  const outbox = { db, create: jest.fn().mockResolvedValue([]) };
  const workspace = new AlertsWorkspaceStore(generations as never, incidents as never, receipts as never,
    { db } as never, { db } as never, outbox as never);
  const appService = { verifiedRuleEpisodeForTriage: jest.fn(), verifiedRuleEpisodeTaskOpening: jest.fn(),
    ruleEpisodeSharesConnection: jest.fn(() => true) };
  const service = new AlertsTriageService(incidents as unknown as Model<AlertIncidentEntity>,
    receipts as unknown as Model<AlertTriageReceiptEntity>, generations as unknown as Model<AlertTriageGenerationEntity>,
    outbox as unknown as Model<AlertsWorkflowOutboxEntity>, workspace, appService as never);
  return { service, incidents, receipts, generations, outbox, session, db, workspace, appService };
}

describe('AlertsTriageService trust and transaction boundaries', () => {
  const canonicalIncident = { id: 'incident-a', tenantId: 'tenant-a', cameraId: 'cam-a', status: 'active',
    lifecycle: 'rule_episode', ruleId: 'rule-a', episodeId: 'episode-a' };
  const taskOpening = { version: 1, tenantId: 'tenant-a', incidentId: 'incident-a', siteId: 'site-a', registryId: 'cam-a',
    ruleId: 'rule-a', episodeId: 'episode-a', openingAlertId: 'alert-a', sourceEventId: 'source-a',
    openedAt: '2026-11-04T02:00:00.000Z', openingHash: 'a'.repeat(64) };
  const taskScope = { tenantId: 'tenant-a', incidentId: 'incident-a', allowedCameraIds: ['cam-a'] };

  it('returns only an owner-verified inert Ledger reference under the same active fence', async () => {
    const f = fixture(canonicalIncident);
    f.appService.verifiedRuleEpisodeTaskOpening.mockResolvedValue(taskOpening);
    await expect(f.service.resolveForLedger(taskScope)).resolves.toEqual({ ...taskOpening, workspaceGeneration: 1 });
    expect(f.appService.verifiedRuleEpisodeTaskOpening).toHaveBeenCalledWith({ tenantId: 'tenant-a', incidentId: 'incident-a',
      ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'cam-a' }, f.session);
    expect(f.generations.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(f.incidents.updateOne).not.toHaveBeenCalled();
    expect(f.receipts.create).not.toHaveBeenCalled();
    expect(f.outbox.create).not.toHaveBeenCalled();
  });

  it('rejects denied cameras and ambiguous owner provenance without issuing a reference', async () => {
    const f = fixture(canonicalIncident);
    await expect(f.service.resolveForLedger({ ...taskScope, allowedCameraIds: ['cam-b'] })).rejects.toThrow('Incident not found');
    expect(f.appService.verifiedRuleEpisodeTaskOpening).not.toHaveBeenCalled();
    f.appService.verifiedRuleEpisodeTaskOpening.mockRejectedValue(new Error('Canonical rule episode opening provenance conflicts'));
    await expect(f.service.resolveForLedger(taskScope)).rejects.toThrow('provenance conflicts');
    expect(f.outbox.create).not.toHaveBeenCalled();
  });

  it('rejects legacy incidents, disconnected owners and a purged workspace', async () => {
    const legacy = fixture();
    await expect(legacy.service.resolveForLedger(taskScope)).rejects.toThrow('Canonical incident opening is unavailable');
    const disconnected = fixture(canonicalIncident);
    disconnected.appService.ruleEpisodeSharesConnection.mockReturnValue(false);
    await expect(disconnected.service.resolveForLedger(taskScope)).rejects.toThrow('Canonical incident opening is unavailable');
    expect(disconnected.db.startSession).not.toHaveBeenCalled();
    const purged = fixture(canonicalIncident);
    purged.generations.findOneAndUpdate.mockImplementation(() => query({ generation: 2, purgedAt: new Date() }));
    await expect(purged.service.resolveForLedger(taskScope)).rejects.toThrow('Alerts workspace has been purged');
    expect(purged.appService.verifiedRuleEpisodeTaskOpening).not.toHaveBeenCalled();
  });

  it('fails closed when the owner or generation is unavailable', async () => {
    const missingOwner = fixture(canonicalIncident);
    Object.assign(missingOwner.service, { appService: undefined });
    await expect(missingOwner.service.resolveForLedger(taskScope)).rejects.toThrow('Canonical incident opening is unavailable');
    const missingFence = fixture(canonicalIncident);
    missingFence.appService.verifiedRuleEpisodeTaskOpening.mockResolvedValue(taskOpening);
    missingFence.generations.findOne.mockImplementation(() => query(null));
    await expect(missingFence.service.resolveForLedger(taskScope)).rejects.toThrow('Canonical incident fence is unavailable');
  });

  it('emits only an owner-verified opening from the same triage transaction', async () => {
    const f = fixture({ id: 'incident-a', tenantId: 'tenant-a', cameraId: 'cam-a', status: 'active',
      lifecycle: 'rule_episode', ruleId: 'rule-a', episodeId: 'episode-a' });
    const opening = { ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'cam-a', openingAlertId: 'alert-a', sourceEventId: 'source-a' };
    f.appService.verifiedRuleEpisodeForTriage.mockResolvedValue(opening as never);
    await f.service.transition(command);
    expect(f.appService.verifiedRuleEpisodeForTriage).toHaveBeenCalledWith({ tenantId: 'tenant-a', incidentId: 'incident-a',
      ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'cam-a' }, f.session);
    expect(f.outbox.create).toHaveBeenCalledWith([expect.objectContaining({ payload: expect.objectContaining({ opening }) })], { session: f.session });
  });

  it('does not emit a rule episode fact if its owner provenance conflicts', async () => {
    const f = fixture({ id: 'incident-a', tenantId: 'tenant-a', cameraId: 'cam-a', status: 'active',
      lifecycle: 'rule_episode', ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'cam-a' });
    f.appService.verifiedRuleEpisodeForTriage.mockRejectedValue(new Error('owner conflict') as never);
    await expect(f.service.transition(command)).rejects.toThrow('owner conflict');
    expect(f.outbox.create).not.toHaveBeenCalled();
    expect(f.session.abortTransaction).toHaveBeenCalled();
  });

  it('rejects an unscoped caller before reading retry receipts', async () => {
    const f = fixture();
    await expect(f.service.transition({ ...command, allowedCameraIds: [] })).rejects.toThrow('Incident not found');
    expect(f.receipts.findOne).not.toHaveBeenCalled();
    expect(f.incidents.updateOne).not.toHaveBeenCalled();
    expect(f.db.startSession).not.toHaveBeenCalled();
  });

  it('refuses a second owner connection before any mutation', async () => {
    const f = fixture();
    f.outbox.db = { startSession: jest.fn() } as typeof f.outbox.db;
    await expect(f.service.transition(command)).rejects.toThrow('one transactional owner connection');
    expect(f.db.startSession).not.toHaveBeenCalled();
  });

  it('writes triage, immutable receipt, generation and event in the same session without changing machine status', async () => {
    const f = fixture();
    const receipt = await f.service.transition(command);
    expect(receipt).toMatchObject({ incidentId: 'incident-a', triageStatus: 'resolved', triageVersion: 1, generation: 1 });
    const update = f.incidents.updateOne.mock.calls[0] as unknown as [unknown, { $set: Record<string, unknown> }, unknown];
    expect(update[1].$set).not.toHaveProperty('status');
    expect(update[2]).toEqual({ session: f.session });
    expect(f.receipts.create).toHaveBeenCalledWith([expect.objectContaining({ receipt })], { session: f.session });
    expect(f.outbox.create).toHaveBeenCalledWith([expect.objectContaining({ eventType: 'alerts.incident.triaged.v1',
      idempotencyKey: receipt.transitionId, payload: expect.objectContaining({ triageStatus: 'resolved', previousTriageStatus: 'new' }) })],
    { session: f.session });
    expect(f.generations.findOneAndUpdate).toHaveBeenCalledWith({ tenantId: 'tenant-a' }, { $inc: { generation: 1 } },
      expect.objectContaining({ session: f.session }));
  });

  it.each(['resolved', 'acknowledged'] as const)('rejects a new %s command against the same target state', async (triageStatus) => {
    const f = fixture({ id: 'incident-a', cameraId: 'cam-a', triageStatus, triageVersion: 1 });
    await expect(f.service.transition({ ...command, targetStatus: triageStatus, expectedVersion: 1 })).rejects.toThrow();
    expect(f.incidents.updateOne).not.toHaveBeenCalled();
  });

  it('never reopens a resolved incident through acknowledge', async () => {
    const f = fixture({ id: 'incident-a', cameraId: 'cam-a', triageStatus: 'resolved', triageVersion: 1 });
    await expect(f.service.transition({ ...command, targetStatus: 'acknowledged', expectedVersion: 1 })).rejects.toThrow();
    expect(f.outbox.create).not.toHaveBeenCalled();
  });

  it('preserves version conflict metadata through the actual Alerts owner RPC exception filter', async () => {
    const f = fixture({ id: 'incident-a', cameraId: 'cam-a', triageStatus: 'acknowledged', triageVersion: 1 });
    const error = await f.service.transition(command).catch((reason: unknown) => reason);
    await expect(firstValueFrom(new HttpRpcExceptionFilter().catch(error, {} as ArgumentsHost))).rejects.toMatchObject({
      status: 409, statusCode: 409, code: 'TRIAGE_VERSION_CONFLICT', currentVersion: 1,
    });
    expect(f.incidents.updateOne).not.toHaveBeenCalled();
  });

  it('blocks an old receipt before replay when the retained fence is purged', async () => {
    const f = fixture();
    f.generations.findOneAndUpdate.mockImplementation(() => query({ generation: 2, purgedAt: new Date() }));
    await expect(f.service.transition(command)).rejects.toThrow('Alerts workspace has been purged');
    expect(f.receipts.findOne).not.toHaveBeenCalled();
    expect(f.incidents.updateOne).not.toHaveBeenCalled();
  });

  it('bounds first-insert races to three complete transactions and never falls back outside the fence', async () => {
    const f = fixture();
    f.generations.findOneAndUpdate.mockImplementation(() => ({ ...query(null), exec: jest.fn().mockRejectedValue({ code: 11000 }) }));
    await expect(f.service.transition(command)).rejects.toThrow('Alerts workspace outcome requires a retry');
    expect(f.db.startSession).toHaveBeenCalledTimes(3);
    expect(f.session.startTransaction).toHaveBeenCalledWith(expect.objectContaining({ maxCommitTimeMS: 10000 }));
    expect(f.receipts.findOne).not.toHaveBeenCalled();
  });
});
