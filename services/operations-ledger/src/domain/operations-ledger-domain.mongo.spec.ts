import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { OperationsLedgerDomainService } from './operations-ledger-domain.service';
import { OperationsLedgerService } from '../operations-ledger.service';
import { OperationsLedgerCommandController } from '../operations-ledger-command.controller';
import { OperationsLedgerTenantPurgeService } from './tenant-purge.service';
import { COMMAND_TOWER_READ_AUDIENCE_V3, COMMAND_TOWER_READ_PURPOSE_V3, commandTowerReadResourceDigestV3,
  type CommandTowerReadAuthorityRequestV3 } from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import type { CommandTowerOwnerReadDependencies } from './command-tower-authorized-read';
import { OperationsAreaEntity, OperationsAreaSchema } from '../models/operations-area.model';
import { OperationsAreaCameraMappingEntity, OperationsAreaCameraMappingSchema } from '../models/operations-area-camera-mapping.model';
import { OperationsAuditLogEntity, OperationsAuditLogSchema } from '../models/operations-audit-log.model';
import { OperationsLedgerEventEntity, OperationsLedgerEventSchema } from '../models/operations-ledger-event.model';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from '../models/operations-ledger-outbox-event.model';
import { OperationsLedgerSettingsEntity, OperationsLedgerSettingsSchema } from '../models/operations-ledger-settings.model';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from '../models/operations-alert-triage-tenant-fence.model';
import { OperationsEscalationEntity, OperationsEscalationSchema } from '../models/operations-escalation.model';
import { OperationsTaskWorkflowEntity, OperationsTaskWorkflowSchema } from '../models/operations-task-workflow.model';
import { OperationsObservationEntity, OperationsObservationSchema } from '../models/operations-observation.model';
import { readAlertsIncidentTaskOpening,readAlertsGenericIncidentTaskOpening } from '../services/incident-task-opening.client';
import { TicketAcceptanceCandidates } from '../services/ticketing-acceptance-candidates';
import { readTicketingDueStaffEligibility } from '../services/ticketing-due-eligibility.client';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { makeTicketingOpenReservationV3, ticketingOpenLookupV3 } from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import type { TicketingWorkflowClosurePolicyV3 } from '@veyviz/contracts/dist/ticketing-workflow-closure-v3';
import { StaffGroupResolveMembersResultSchema } from '@veyviz/contracts/dist/staff-group-v1';
import {StaffTaskAssignResultSchema} from '@veyviz/contracts/dist/staff-follow-up-v1';
jest.mock('../services/incident-task-opening.client',()=>({readAlertsIncidentTaskOpening:jest.fn(),readAlertsGenericIncidentTaskOpening:jest.fn()}));
jest.mock('../services/ticketing-due-eligibility.client', () => ({ readTicketingDueStaffEligibility: jest.fn() }));

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const databaseName = `veyviz_i5_ledger_${randomUUID().replace(/-/g, '')}`;
const ownedDatabase = /^veyviz_i5_ledger_[a-f0-9]{32}$/;
const collections = ['operations_audit_logs', 'operations_ledger_events', 'operations_ledger_outbox_events', 'operations_ledger_settings', 'operations_escalations', 'operations_alert_triage_tenant_fences', 'operations_task_workflows','operations_observations','operations_areas','operations_area_camera_mappings'];
const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
const policy = { revision: 'current', attendanceDueMs: 60000, escalationRoleId: 'role-supervisor',
  transitionRoles: Object.fromEntries(actions.map(action => [action, ['supervisor']])),
  evidenceKinds: Object.fromEntries(actions.map(action => [action, ['recordingId']])) };

describe('Ledger decisions and overdue facts — real Mongo', () => {
  let connection: Connection;
  let events: Model<OperationsLedgerEventEntity>;
  let audits: Model<OperationsAuditLogEntity>;
  let outbox: Model<OperationsLedgerOutboxEventEntity>;
  let settings: Model<OperationsLedgerSettingsEntity>;
  let escalations: Model<OperationsEscalationEntity>;
  let domain: OperationsLedgerDomainService;
  let workflows: Model<OperationsTaskWorkflowEntity>;
  let observations: Model<OperationsObservationEntity>;
  let areas: Model<OperationsAreaEntity>;
  let mappings: Model<OperationsAreaCameraMappingEntity>;

  beforeAll(async () => {
    if (!uri) throw new Error('ALERTS_INTEGRATION_MONGO_URI required');
    if (!ownedDatabase.test(databaseName)) throw new Error('Refusing non-fixture Ledger database');
    connection = await createConnection(uri!, { dbName: databaseName, autoIndex: false, autoCreate: false }).asPromise();
    const auditSchema = OperationsAuditLogSchema.clone();
    auditSchema.pre('save', function () {
      if (this.actorId === 'fixture-audit-failure') throw new Error('fixture_audit_failure');
    });
    const tenantFence = connection.model(OperationsAlertTriageTenantFenceEntity.name, OperationsAlertTriageTenantFenceSchema);
    await tenantFence.createCollection();
    events = connection.model(OperationsLedgerEventEntity.name, OperationsLedgerEventSchema);
    audits = connection.model(OperationsAuditLogEntity.name, auditSchema);
    outbox = connection.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
    settings = connection.model(OperationsLedgerSettingsEntity.name, OperationsLedgerSettingsSchema);
    const escalationSchema = OperationsEscalationSchema.clone();
    escalationSchema.pre('save', function () { if (this.target === 'fixture-failed-role') throw new Error('fixture_escalation_failure'); });
    escalations = connection.model(OperationsEscalationEntity.name, escalationSchema);
    workflows = connection.model(OperationsTaskWorkflowEntity.name, OperationsTaskWorkflowSchema);
    observations = connection.model(OperationsObservationEntity.name,OperationsObservationSchema);
    areas = connection.model(OperationsAreaEntity.name, OperationsAreaSchema);
    mappings = connection.model(OperationsAreaCameraMappingEntity.name, OperationsAreaCameraMappingSchema);
    for (const model of [events, audits, outbox, settings, escalations, workflows,observations,areas,mappings] as Model<any>[]) {
      if (!collections.includes(model.collection.name)) throw new Error('Unowned fixture collection');
      await model.createCollection();
      await model.createIndexes();
    }
    domain = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(domain, { eventModel: events, auditModel: audits, outboxModel: outbox, settingsModel: settings, areaModel: areas, mappingModel: mappings, observationModel:observations,escalationModel: escalations, workflows, escalationRoleActive: jest.fn().mockResolvedValue(true), staffAssigneesEligible: jest.fn().mockResolvedValue(true) });
  }, 60000);

  beforeEach(async () => {
    Object.assign(domain, { escalationRoleActive: jest.fn().mockResolvedValue(true), staffAssigneesEligible: jest.fn().mockResolvedValue(true) });
    await connection.model(OperationsAlertTriageTenantFenceEntity.name).deleteMany({});
    await Promise.all([events.deleteMany({}), audits.deleteMany({}), outbox.deleteMany({}), settings.deleteMany({}), escalations.deleteMany({}), workflows.deleteMany({}),observations.deleteMany({}),areas.deleteMany({}),mappings.deleteMany({})]);
    await settings.create({ tenantId: 'tenant', enabled: true, enabledSiteIds: [], rulePacks: [], updatedBy: 'fixture', taskPolicy: policy });
  });

  afterAll(async () => {
    try {
      if (connection?.db && ownedDatabase.test(connection.name)) {
        const actual = (await connection.db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name);
        if (actual.some(name => !collections.includes(name))) throw new Error('Unexpected collection in fixture; refusing broad cleanup');
        for (const name of actual) await connection.db.dropCollection(name);
      }
    } finally { await connection?.close(); }
  }, 60000);

  async function seed(id: string, task?: Record<string, unknown>) {
    await events.collection.insertOne({ id, idempotencyKey: `seed-${id}`, tenantId: 'tenant', siteId: 'site', areaId: 'area',
      ruleId: 'rule', rulePackId: 'rule-pack', title: 'fixture', plainLanguageIssue: 'fixture', limitation: 'fixture',
      status: 'open', occurredAt: new Date(0), cameraId: 'camera', evidenceHealth: {}, evidenceRefs: { recordingId: 'recording' },
      financialBasisStatus: 'unknown', priority: 'medium', version: 1, incidentLocked: false, ...(task ? { task } : {}) } as any);
  }


  async function seedTicket(assignRole = 'supervisor', closureRoles?: { resolve: string[]; verify: string[] }) {
    await domain.writeTaskPolicy({
      tenantId: 'tenant', actorId: 'operator', actorRole: 'supervisor', commandId: 'ticket-workflow',
      expectedRevision: null, workflowId: 'ticket-workflow', name: 'Ticket workflow',
      cameraIds: ['camera'], allowedCameraIds: ['camera'],
      policy: { ...policy, revision: 'ticket-r1', acceptanceDueMs: 5000,
        transitionRoles: { ...policy.transitionRoles, assign: [assignRole], ...closureRoles },
      },
    });
    await seed('ticket-event');
    await events.updateOne({ tenantId: 'tenant', id: 'ticket-event' }, { $set: {
      registryId: 'camera',
      sourceEventIds: ['ticket-source'],
      ticketV3: {
        cycleId: 'ticket-cycle', incidentId: 'ticket-incident', openingAlertId: 'ticket-opening', sourceEventId: 'ticket-source',
        state: 'unclaimed', severity: 'critical', assigneeId: null, assignedGroupId: 'group', staffGroupRevision: 2,
        workflowId: 'ticket-workflow', policyRevision: 'ticket-r1', verificationRequired: true, acceptanceDueAt: 1000,
      },
    } });
    const authority = {
      tenantId: 'tenant', siteId: 'site', registryId: 'camera', actorId: 'staff', actorRole: 'supervisor',
      groupId: 'group', groupRevision: 2, workflowId: 'ticket-workflow', policyRevision: 'ticket-r1',
    };
    const command = { eventId: 'ticket-event', cycleId: 'ticket-cycle', commandId: 'ticket-claim', expectedVersion: 1, action: 'claim' };
    return { authority, command };
  }

  describe('V3 generic Ticketing opening', () => {
    const opening = {
      sourceKind: 'generic_alert' as const, incidentId: 'ticket-incident', siteId: 'site', registryId: 'camera',
      openingAlertId: 'alert-opening', sourceEventId: 'alert-opening', sourceActionableId: 'alert-action',
      sourceActionableHash: 'a'.repeat(64), admissionDigest: 'b'.repeat(64), catalogBindingDigest: 'c'.repeat(64),
    };
    const owner = {
      version: 1 as const, tenantId: 'tenant', workspaceGeneration: 4, opening,
      display: { typeKey: 'intrusion', typeLabel: 'Intrusion', category: 'suspicious' as const, severity: 'critical' as const,
        occurredAtMs: 1000, receivedAtMs: 2000, timeAssurance: 'unverified' as const },
      evidence: { available: false as const, reason: 'source_media_unavailable' as const },
    };
    const command = { opening, workspaceGeneration: 4, decisionId: 'ticket-decision', decisionRevision: 3,
      workflowId: 'ticket-workflow', policyRevision: 'ticket-r1', groupId: 'group', groupRevision: 2 };
    const reservation = makeTicketingOpenReservationV3({
      version: 3, tenantId: 'tenant', ...command,
      routing: { policyId: 'matrix', revision: 1, digest: 'd'.repeat(64), ruleId: 'routing-rule', areaId: 'area',
        areaRevision: 'ledger-area:11111111-1111-4111-8111-111111111111' },
    });
    const lookup = ticketingOpenLookupV3(reservation);
    const verifiedReservation = { status: 'reserved', lookup, reservation };
    const namedWorkflowWrite = {
      tenantId: 'tenant', actorId: 'operator', actorRole: 'supervisor', commandId: 'open-ticket-workflow',
      expectedRevision: null, workflowId: command.workflowId, name: 'Ticket workflow',
      cameraIds: ['camera'], allowedCameraIds: ['camera'],
      policy: { ...policy, revision: command.policyRevision, acceptanceDueMs: 5000 },
      ticketingClosure: { verificationRequired: true },
    };
    let originalFlag: string | undefined;
    let originalTenant: string | undefined;

    beforeEach(async () => {
      originalFlag = process.env.TICKETING_GROUP_ROUTING_ENABLED;
      originalTenant = process.env.TICKETING_STAFF_GROUPS_TENANT_ID;
      process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
      process.env.TICKETING_STAFF_GROUPS_TENANT_ID = 'tenant';
      await domain.writeTaskPolicy(namedWorkflowWrite);
      jest.mocked(readAlertsGenericIncidentTaskOpening).mockResolvedValue(owner);
    });
    afterEach(() => {
      if (originalFlag === undefined) delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
      else process.env.TICKETING_GROUP_ROUTING_ENABLED = originalFlag;
      if (originalTenant === undefined) delete process.env.TICKETING_STAFF_GROUPS_TENANT_ID;
      else process.env.TICKETING_STAFF_GROUPS_TENANT_ID = originalTenant;
      jest.mocked(readAlertsGenericIncidentTaskOpening).mockReset();
    });

    it('writes and replays the scoped closure revision and protects its active V3 ticket', async () => {
      const { tenantId, workflowId, commandId } = namedWorkflowWrite;
      const stored = await workflows.findOne({ tenantId, workflowId }).select('+ticketClosurePolicyV3').lean();
      expect(stored?.ticketClosurePolicyV3).toEqual({
        schemaVersion: 'ticketingWorkflowClosureV3', tenantId, workflowId, workflowRevision: command.policyRevision,
        evidenceKinds: { resolve: ['recordingId'], verify: ['recordingId'] },
        verification: { required: true, requireDistinctActor: true },
      });
      await expect(domain.writeTaskPolicy(namedWorkflowWrite)).resolves.toMatchObject({
        policy: { revision: command.policyRevision }, ticketingClosure: { verificationRequired: true },
      });
      await expect(domain.writeTaskPolicy({ ...namedWorkflowWrite, ticketingClosure: { verificationRequired: false } }))
        .rejects.toThrow('LEDGER_COMMAND_CONFLICT');
      await expect(domain.writeTaskPolicy({ ...namedWorkflowWrite, tenantId: 'foreign' }))
        .rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
      await expect(domain.openGenericTicketV3(tenantId, command)).resolves.toMatchObject({
        transition: { action: 'open', state: 'unclaimed' },
      });
      await expect(domain.writeTaskPolicy({
        ...namedWorkflowWrite, commandId: 'new-closure', expectedRevision: command.policyRevision,
        policy: { ...namedWorkflowWrite.policy, revision: 'ticket-r2' },
      })).rejects.toThrow('LEDGER_TASK_POLICY_OPEN_CYCLES');
      expect(await audits.countDocuments({ tenantId, commandId })).toBe(1);
    });

    it('opens one unclaimed V3 ticket and replays the original decision receipt across retries', async () => {
      const results = await Promise.all([domain.openGenericTicketV3('tenant', command), domain.openGenericTicketV3('tenant', command)]);
      const receipt = results[0];
      expect(receipt).toMatchObject({ decisionRevision: 3, workspaceGeneration: 4, transition: {
        action: 'open', state: 'unclaimed', assigneeId: null, severity: 'critical', incidentId: opening.incidentId,
        sourceEventId: opening.sourceEventId, assignedGroupId: 'group', staffGroupRevision: 2, eventVersion: 2,
      } });
      expect(results[1]).toEqual(receipt);
      const eventId = receipt!.transition.eventId;
      const persisted = await events.findOne({ tenantId: 'tenant', id: eventId }).select('+ticketV3').lean().exec();
      expect(persisted).toMatchObject({ version: 2, priority: 'high', ticketV3: {
        cycleId: receipt!.transition.cycleId, verificationRequired: true, acceptanceDueAt: expect.any(Number),
      } });
      expect(persisted?.task).toBeUndefined();
      jest.mocked(readAlertsGenericIncidentTaskOpening).mockRejectedValueOnce(new Error('held'));
      await expect(domain.openGenericTicketV3('tenant', command)).resolves.toEqual(receipt);
      await expect(domain.openGenericTicketV3('tenant', { ...command, decisionRevision: 4 })).rejects.toThrow('TICKET_OPEN_COMMAND_CONFLICT');
      expect(await events.countDocuments({ tenantId: 'tenant' })).toBe(1);
      expect(await audits.countDocuments({ tenantId: 'tenant', action: 'ticket.open' })).toBe(1);
      expect(await outbox.countDocuments({ tenantId: 'tenant', eventId })).toBe(1);
    });

    describe('exact opening reservation reconciliation', () => {
      it('exposes one exact committed native ticket only through a current signed Command Tower area scope', async () => {
        const result = await domain.openReservedGenericTicketV3(lookup, verifiedReservation, owner);
        if (result?.status !== 'committed') throw new Error('missing committed fixture ticket');
        const { eventId, cycleId } = result.transition;
        const { tenantId, opening: { siteId, registryId, incidentId }, routing: { areaId } } = reservation.witness;
        const otherArea = 'other-area';
        for (const id of [areaId, otherArea]) {
          await areas.create({ tenantId, siteId, id, name: id, areaType: 'custom', enabled: true });
          await mappings.create({ tenantId, siteId, id, areaId: id, cameraId: registryId,
            role: 'overview', drawingRef: { id: 'fixture' }, enabled: true });
        }
        const token = 'fixture-ledger-workload-token';
        const issuer = 'https://idp.example.test/keycloak/realms/tenant';
        const session = { kind: 'sid', id: 'fixture-session' } as const;
        const actor = { tenantId, subject: 'fixture-human', session, permissionId: 'operations.ledger.read', sessionActive: true };
        const authority = (id: string) => ({ ...actor, scope: { tenantId, expiresAt: Date.now() + 30_000,
          sites: [{ siteId, label: 'Fixture site', areas: [{ areaId: id, registryIds: [registryId] }] }] } });
        const verifyAssertion = jest.fn();
        const resolve = jest.fn().mockResolvedValue(authority(areaId));
        const dependencies: CommandTowerOwnerReadDependencies = {
          enabled: true, currentAuthority: { resolve },
          idp: { trustedRealm: () => ({ issuer, jwksUrl: issuer + '/protocol/openid-connect/certs' }), verifier: { verifyAssertion } },
        };
        const controller = (deps?: CommandTowerOwnerReadDependencies) => new OperationsLedgerCommandController(
          new OperationsLedgerService(domain, undefined, deps), Object.create(OperationsLedgerTenantPurgeService.prototype),
        );
        const resource = { kind: 'drilldown', query: { level: 'tickets', state: 'all', siteId, from: 0, to: 3000, limit: 5 } } as const;
        const detail = { kind: 'ticket', selection: { siteId, registryId, incidentId, eventId, cycleId } } as const;
        const wire = (selected: CommandTowerReadAuthorityRequestV3['resource']) => ({
          tenantId, internalToken: token, body: { version: 3, tenantId, assertion: 'fixture.header.signature', resource: selected },
        });
        const prove = (selected: CommandTowerReadAuthorityRequestV3['resource']) => {
          const iat = Math.floor(Date.now() / 1000);
          verifyAssertion.mockResolvedValueOnce({ ok: true, payload: {
            iss: issuer, aud: COMMAND_TOWER_READ_AUDIENCE_V3, purpose: COMMAND_TOWER_READ_PURPOSE_V3, principalType: 'user',
            sub: actor.subject, tenantId, session, iat, exp: iat + 10,
            resourceDigest: commandTowerReadResourceDigestV3({ tenantId, resource: selected }),
          } });
        };
        const beforeKey = process.env.INTERNAL_SERVICE_TOKEN;
        const beforeFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
        process.env.INTERNAL_SERVICE_TOKEN = token;
        delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
        try {
          await expect(controller().readCommandTower(wire(resource))).resolves.toBeNull();
          const mounted = controller(dependencies);
          await expect(mounted.readCommandTower({ ...wire(resource), internalToken: 'wrong' }))
            .rejects.toMatchObject({ error: { statusCode: 403 } });
          prove(detail);
          await expect(mounted.readCommandTower(wire(resource))).resolves.toBeNull();
          expect(resolve).not.toHaveBeenCalled();
          prove(resource);
          await expect(mounted.readCommandTower(wire(resource))).resolves.toMatchObject({
            status: 'tickets', tickets: [{ eventId, incidentId, registryId, actions: [] }],
          });
          prove(detail);
          await expect(mounted.readCommandTower(wire(detail))).resolves.toMatchObject({
            status: { eventId, task: { cycleId } }, timeline: [{ action: 'open', eventId }],
          });
          resolve.mockResolvedValue(authority(otherArea));
          prove(resource);
          await expect(mounted.readCommandTower(wire(resource))).resolves.toMatchObject({ status: 'tickets', tickets: [] });
          prove(detail);
          await expect(mounted.readCommandTower(wire(detail))).resolves.toBeNull();
          resolve.mockResolvedValue(authority(areaId)).mockResolvedValueOnce(authority(areaId)).mockResolvedValueOnce(authority(otherArea));
          prove(detail);
          await expect(mounted.readCommandTower(wire(detail))).resolves.toBeNull();
          await audits.updateOne({ tenantId, commandId: cycleId }, { $set: { commandDigest: 'f'.repeat(64) } });
          prove(detail);
          await expect(mounted.readCommandTower(wire(detail))).resolves.toBeNull();
        } finally {
          if (beforeKey === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
          else process.env.INTERNAL_SERVICE_TOKEN = beforeKey;
          if (beforeFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
          else process.env.INTERNAL_SERVICE_TOKEN_FILE = beforeFile;
        }
      });

      it('commits one exact reservation and reconciles its original receipt after cycle replacement', async () => {
        const results = await Promise.all([
          domain.openReservedGenericTicketV3(lookup, verifiedReservation, owner),
          domain.openReservedGenericTicketV3(lookup, verifiedReservation, owner),
        ]);
        const receipt = results[0];
        if (receipt?.status !== 'committed') throw new Error('expected reserved opening receipt');
        expect(results[1]).toEqual(receipt);
        expect(receipt).toMatchObject({ lookup, transition: { action: 'open', state: 'unclaimed', eventVersion: 2 } });
        const { eventId, commandId } = receipt.transition;
        expect(await audits.findOne({ tenantId: 'tenant', commandId }).lean().exec()).toMatchObject({
          commandOutcome: { reservation, transition: receipt.transition },
        });
        await events.updateOne({ tenantId: 'tenant', id: eventId }, {
          $set: { 'ticketV3.cycleId': 'reopened-cycle' }, $inc: { version: 1 },
        }).exec();
        await expect(domain.readReservedGenericTicketOpeningV3(lookup)).resolves.toEqual(receipt);
        for (const altered of [
          { ...lookup, siteId: 'other-site' }, { ...lookup, registryId: 'other-camera' },
          { ...lookup, sourceActionableId: 'other-action' }, { ...lookup, reservationDigest: 'f'.repeat(64) },
        ]) {
          await expect(domain.readReservedGenericTicketOpeningV3(altered)).resolves.toEqual({ status: 'conflict', lookup: altered });
        }
        expect(await events.countDocuments({ tenantId: 'tenant' })).toBe(1);
        expect(await audits.countDocuments({ tenantId: 'tenant', action: 'ticket.open' })).toBe(1);
        expect(await outbox.countDocuments({ tenantId: 'tenant', eventId })).toBe(1);
        expect(readAlertsGenericIncidentTaskOpening).not.toHaveBeenCalled();
      });

      async function openOverdueTicket(reserved = reservation) {
        const scopedLookup = ticketingOpenLookupV3(reserved);
        const receipt = await domain.openReservedGenericTicketV3(scopedLookup,
          { status: 'reserved', lookup: scopedLookup, reservation: reserved },
          { ...owner, opening: reserved.witness.opening });
        if (receipt?.status !== 'committed') throw new Error('expected reserved opening receipt');
        const { tenantId, eventId, cycleId, eventVersion, assignedGroupId: groupId, staffGroupRevision: groupRevision } =
          receipt.transition;
        const acceptanceDueAt = 1000;
        const updated = await events.updateOne({ tenantId, id: eventId, version: eventVersion }, {
          $set: { 'ticketV3.acceptanceDueAt': acceptanceDueAt },
        });
        expect(updated.matchedCount).toBe(1);
        const identity = { tenantId, eventId, cycleId, eventVersion };
        return {
          ...identity, acceptanceDueAt,
          eligibility: {
            tenantId,
            request: { groupId, siteId: reserved.witness.opening.siteId, registryId: reserved.witness.opening.registryId,
              areaId: reserved.witness.routing.areaId, workflowId: reserved.witness.workflowId,
              policyRevision: reserved.witness.policyRevision, requiredRoleIds: ['supervisor'] },
            result: { available: true, groupId, rev: groupRevision, groupName: 'Fixture group',
              leadPrincipalId: 'staff-a', supervisorPrincipalId: 'supervisor-a',
              escalationPolicy: { onUnattended: 'notify_supervisor', maxAutoReassignAttempts: 2 },
              members: [{ principalId: 'staff-a', label: 'Fixture staff', enabled: true, onDuty: true,
                isLead: true, cameraAuthorized: true, hasRequiredTaskRoles: true }] },
          },
          history: { ...identity, groupId, groupRevision, priorAutomaticAssigneeIds: [],
            supervisorEscalated: false, roundRobinAfterPrincipalId: null },
        };
      }

      it('filters current site tickets by committed area and staff group without disclosing hidden choices', async () => {
        const { tenantId, routing: { areaId }, groupId } = reservation.witness;
        const { siteId, registryId } = opening;
        const areasInScope = [areaId, 'another-area'];
        const fixtures = [
          [areaId, groupId],
          [areaId, groupId],
          ['another-area', 'another-group'],
          ['hidden-area', 'hidden-group'],
        ];
        for (const id of [...areasInScope, 'hidden-area']) {
          await areas.create({ tenantId, siteId, id, name: `Name for ${id}`, areaType: 'custom', enabled: true });
          await mappings.create({ tenantId, siteId, id, areaId: id, cameraId: registryId,
            role: 'overview', drawingRef: { id: 'fixture' }, enabled: true });
        }
        const ids: string[] = [];
        for (const [index, [ticketArea, ticketGroup]] of fixtures.entries()) {
          const source = 'filter-opening-' + index;
          const selected = makeTicketingOpenReservationV3({
            ...reservation.witness, decisionId: 'filter-decision-' + index, groupId: ticketGroup,
            routing: { ...reservation.witness.routing, areaId: ticketArea },
            opening: { ...opening, incidentId: 'filter-incident-' + index, openingAlertId: source,
              sourceEventId: source, sourceActionableId: 'filter-action-' + index },
          });
          ids.push((await openOverdueTicket(selected)).eventId);
        }
        const scope = { tenantId, expiresAt: Date.now() + 60_000, sites: [{ siteId, label: 'Fixture site',
          areas: areasInScope.map(id => ({ areaId: id, registryIds: [registryId] })) }] };
        const summary = { level: 'site', state: 'all', siteId, from: 0, to: 3000, limit: 1 };
        const legacy = await domain.listCommandTowerSiteTicketsV3(scope, summary);
        expect(legacy).toMatchObject({ status: 'sites', sites: [{ total: 3 }] });
        expect(legacy).not.toHaveProperty('filterChoices');
        await expect(domain.listCommandTowerSiteTicketsV3(scope, { ...summary, includeFilterChoices: '1' }))
          .resolves.toMatchObject({ status: 'sites', sites: [{ total: 3 }], filterChoices: {
            areas: [...areasInScope].sort().map(id => ({ areaId: id, label: `Name for ${id}` })),
            staffGroupIds: [groupId, 'another-group'].sort(),
          } });
        const filter = { ...summary, level: 'tickets', areaId, staffGroupId: groupId };
        const page = await domain.listCommandTowerSiteTicketsV3(scope, filter);
        if (page?.status !== 'tickets' || !page.nextCursor) throw new Error('Missing scoped ticket page');
        const next = await domain.listCommandTowerSiteTicketsV3(scope, { ...filter, cursor: page.nextCursor });
        expect(next?.status).toBe('tickets');
        expect([...page.tickets, ...(next?.status === 'tickets' ? next.tickets : [])].map(ticket => ticket.eventId).sort())
          .toEqual(ids.slice(0, 2).sort());
        await expect(domain.listCommandTowerSiteTicketsV3(scope, { ...filter, cursor: page.nextCursor,
          areaId: 'another-area', staffGroupId: 'another-group' })).resolves.toBeNull();
        await expect(domain.listCommandTowerSiteTicketsV3(scope, { ...filter, staffGroupId: 'another-group' }))
          .resolves.toMatchObject({ status: 'tickets', tickets: [] });
        await expect(domain.listCommandTowerSiteTicketsV3(scope, { ...filter, areaId: 'hidden-area' })).resolves.toBeNull();
      });

      it('revisits a due page left unprocessed when the sweep is interrupted after saving its position', async () => {
        const first = await openOverdueTicket();
        const second = await openOverdueTicket(makeTicketingOpenReservationV3({
          ...reservation.witness, decisionId: 'restart-decision',
          opening: { ...opening, incidentId: 'restart-incident', openingAlertId: 'restart-opening',
            sourceEventId: 'restart-opening', sourceActionableId: 'restart-action' },
        }));
        const { tenantId } = first;
        const secondDueAt = first.acceptanceDueAt + 1;
        await events.updateOne({ tenantId, id: second.eventId }, { $set: { 'ticketV3.acceptanceDueAt': secondDueAt } });
        const readEligibility = jest.mocked(readTicketingDueStaffEligibility);
        const result = StaffGroupResolveMembersResultSchema.parse(first.eligibility.result);
        if (!result.available) throw new Error('Fixture staff group unavailable');
        readEligibility.mockResolvedValue({ tenantId, request: first.eligibility.request, result });
        const newReader = () => new TicketAcceptanceCandidates(events, settings, workflows, audits, domain);
        const isReady = jest.fn().mockResolvedValue(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        const run = (candidates: TicketAcceptanceCandidates) => domain.runAcceptanceDueTasks({
          tenantId, limit: 1, ticketV3: { enabled: true, candidates, effects: { isReady } },
        });
        const auditScope = { tenantId, action: 'ticket.acceptance_escalation' };
        try {
          await expect(run(newReader())).resolves.toMatchObject({
            ticketV3: { scanned: 0, confirmed: 0, reconciliationPending: true },
          });
          await expect(settings.findOne({ tenantId }).lean()).resolves.toMatchObject({
            ticketV3AcceptanceCursor: { eventId: first.eventId, dueAt: first.acceptanceDueAt },
            ticketV3AcceptanceCursorVersion: 1,
          });
          expect(await audits.countDocuments(auditScope)).toBe(0);
          await expect(run(newReader())).resolves.toMatchObject({ ticketV3: { scanned: 1, confirmed: 1 } });
          const advanced = await settings.findOne({ tenantId }).lean().orFail();
          expect(advanced).toMatchObject({ ticketV3AcceptanceCursorVersion: 2 });
          expect(advanced).not.toHaveProperty('ticketV3AcceptanceCursor');
          await expect(audits.findOne(auditScope).lean()).resolves.toMatchObject({ entityId: second.eventId });
          await expect(run(newReader())).resolves.toMatchObject({ ticketV3: { scanned: 1, confirmed: 1 } });
          await expect(run(newReader())).resolves.toMatchObject({ ticketV3: { scanned: 0, confirmed: 0 } });
          for (const { eventId } of [first, second]) {
            expect(await audits.countDocuments({ ...auditScope, entityId: eventId })).toBe(1);
            expect(await outbox.countDocuments({ tenantId, eventId, 'envelope.action': 'escalate' })).toBe(1);
          }
        } finally {
          readEligibility.mockReset();
        }
      });

      it('holds an overdue generic V3 ticket for the wrong scope or a stale opening revision', async () => {
        const cut = await openOverdueTicket();
        const { tenantId, eventId, cycleId, eventVersion, acceptanceDueAt } = cut;
        const eventScope = { tenantId, id: eventId };
        const readDueCuts = jest.fn(async ({ sweepAsOf }: { sweepAsOf: number }) => [{ ...cut, sweepAsOf }]);
        const input = { tenantId, limit: 1, ticketV3: { enabled: true, candidates: { readDueCuts },
          effects: { isReady: jest.fn().mockResolvedValue(true) } } };
        const held = { scanned: 0, emitted: 0, ticketV3: { scanned: 1, confirmed: 0, reconciliationPending: true } };
        readDueCuts.mockImplementationOnce(async ({ sweepAsOf }) => [{
          ...cut, sweepAsOf, eligibility: { ...cut.eligibility, request: { ...cut.eligibility.request, areaId: 'other-area' } },
        }]);
        await expect(domain.runAcceptanceDueTasks(input)).resolves.toEqual(held);
        const rotated = await audits.updateOne({ tenantId, entityId: eventId, commandId: cycleId, action: 'ticket.open' }, {
          $set: { 'commandOutcome.reservation.witness.routing.areaRevision': 'ledger-area:22222222-2222-4222-8222-222222222222' },
        });
        expect(rotated.matchedCount).toBe(1);
        await expect(domain.runAcceptanceDueTasks(input)).resolves.toEqual(held);
        const stored = await events.findOne(eventScope).select('+ticketV3').lean().orFail();
        expect(stored).toMatchObject({ sourceKind: 'generic_alert', version: eventVersion,
          ticketV3: { cycleId, acceptanceDueAt, state: 'unclaimed' } });
        expect(stored).not.toHaveProperty('areaId');
        expect(await audits.countDocuments({ tenantId, entityId: eventId, action: 'ticket.acceptance_escalation' })).toBe(0);
        const facts = await outbox.find({ tenantId, eventId }).lean();
        expect(facts).toHaveLength(1);
        expect(facts[0]).toMatchObject({ envelope: { action: 'open', cycleId, eventVersion } });
      });

      it('settles ten overdue generic V3 tickets once across three concurrent sweeps', async () => {
        const cuts: Awaited<ReturnType<typeof openOverdueTicket>>[] = [];
        for (let index = 0; index < 10; index++) {
          const sourceEventId = 'sweep-opening-' + index;
          const exactReservation = makeTicketingOpenReservationV3({
            ...reservation.witness, decisionId: 'sweep-decision-' + index,
            opening: { ...opening, incidentId: 'sweep-incident-' + index, openingAlertId: sourceEventId,
              sourceEventId, sourceActionableId: 'sweep-action-' + index },
          });
          cuts.push(await openOverdueTicket(exactReservation));
        }
        const tenantId = owner.tenantId;
        let startSweeps!: () => void;
        const ready = new Promise<void>(resolve => { startSweeps = resolve; });
        let workersReady = 0;
        const readDueCuts = jest.fn(async ({ sweepAsOf }: { sweepAsOf: number }) => {
          if (++workersReady === 3) startSweeps();
          await ready;
          return cuts.map(cut => ({ ...cut, sweepAsOf }));
        });
        const input = { tenantId, limit: 10, ticketV3: { enabled: true, candidates: { readDueCuts },
          effects: { isReady: jest.fn().mockResolvedValue(true) } } };
        const expected = { scanned: 0, emitted: 0, ticketV3: { scanned: 10, confirmed: 10, reconciliationPending: false } };
        const results = await Promise.all(Array.from({ length: 3 }, () => domain.runAcceptanceDueTasks(input)));
        expect(results).toEqual([expected, expected, expected]);
        await expect(domain.runAcceptanceDueTasks(input)).resolves.toEqual(expected);

        const ids = cuts.map(cut => cut.eventId).sort();
        const records = await audits.find({ tenantId, action: 'ticket.acceptance_escalation' }).lean();
        expect(records.map(record => record.entityId).sort()).toEqual(ids);
        expect(new Set(records.map(record => record.commandId)).size).toBe(10);
        const factScope = { tenantId, eventType: 'operations.ledger.ticket.transition.v3' };
        const escalated = await outbox.find({ ...factScope, 'envelope.action': 'escalate' }).lean();
        expect(escalated.map(fact => fact.eventId).sort()).toEqual(ids);
        expect(escalated.map(fact => fact.idempotencyKey).sort()).toEqual(records.map(record => record.commandId).sort());
        expect(await outbox.countDocuments(factScope)).toBe(20);
        const settled = await events.find({ tenantId }).select('+ticketV3').lean();
        expect(settled.map(event => event.id).sort()).toEqual(ids);
        for (const event of settled) {
          expect(event).toMatchObject({ sourceKind: 'generic_alert', version: 3, ticketV3: { state: 'unclaimed' } });
          expect(event).not.toHaveProperty('areaId');
          expect(event.ticketV3).not.toHaveProperty('acceptanceDueAt');
        }
      }, 60000);

      it('distinguishes exact absence from invalid reservation scope and unavailable owner evidence', async () => {
        await expect(domain.readReservedGenericTicketOpeningV3(lookup)).resolves.toEqual({ status: 'absent', lookup });
        const invalid = { ...lookup, reservationId: 'other' };
        await expect(domain.readReservedGenericTicketOpeningV3(invalid)).resolves.toEqual({ status: 'conflict', lookup: invalid });
        const foreign = ticketingOpenLookupV3(makeTicketingOpenReservationV3({ ...reservation.witness, tenantId: 'foreign' }));
        await expect(domain.readReservedGenericTicketOpeningV3(foreign)).resolves.toEqual({ status: 'unavailable', lookup: foreign });
        await expect(domain.openReservedGenericTicketV3(lookup, verifiedReservation, {
          ...owner, workspaceGeneration: 5,
        })).resolves.toEqual({ status: 'unavailable', lookup });
        await expect(domain.openReservedGenericTicketV3(lookup, {
          ...verifiedReservation, reservation: { ...reservation, reservationDigest: 'f'.repeat(64) },
        }, owner)).resolves.toEqual({ status: 'unavailable', lookup });
        delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
        await expect(domain.readReservedGenericTicketOpeningV3(lookup)).resolves.toEqual({ status: 'unavailable', lookup });
        await expect(domain.openReservedGenericTicketV3(lookup, verifiedReservation, owner)).resolves.toEqual({ status: 'unavailable', lookup });
        expect(await audits.countDocuments({ action: 'ticket.open' })).toBe(0);
        expect(await outbox.countDocuments()).toBe(0);
      });

      it('cannot adopt an existing legacy opening audit and preserves legacy replay', async () => {
        const legacy = await domain.openGenericTicketV3('tenant', command);
        expect(legacy).toMatchObject({ transition: { action: 'open', state: 'unclaimed' } });
        await expect(domain.readReservedGenericTicketOpeningV3(lookup)).resolves.toEqual({ status: 'conflict', lookup });
        await expect(domain.openReservedGenericTicketV3(lookup, verifiedReservation, owner)).resolves.toEqual({ status: 'conflict', lookup });
        await expect(domain.openGenericTicketV3('tenant', command)).resolves.toEqual(legacy);
        const nextReservation = makeTicketingOpenReservationV3({ ...reservation.witness, decisionId: 'reserved-again' });
        const nextLookup = ticketingOpenLookupV3(nextReservation);
        await expect(domain.openReservedGenericTicketV3(nextLookup, {
          status: 'reserved', lookup: nextLookup, reservation: nextReservation,
        }, owner)).resolves.toEqual({ status: 'conflict', lookup: nextLookup });
        expect(await audits.countDocuments({ action: 'ticket.open' })).toBe(1);
        expect(await outbox.countDocuments()).toBe(1);
      });
    });

    it('holds V3 opening without a fresh exact Alerts generation and workflow', async () => {
      delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
      await expect(domain.openGenericTicketV3('tenant', command)).resolves.toBeNull();
      process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
      await expect(domain.openGenericTicketV3('tenant', { ...command, workspaceGeneration: 3 })).resolves.toBeNull();
      await expect(domain.openGenericTicketV3('tenant', {
        ...command, opening: { ...opening, catalogBindingDigest: 'd'.repeat(64) },
      })).resolves.toBeNull();
      await expect(domain.openGenericTicketV3('foreign', command)).resolves.toBeNull();
      await expect(domain.openGenericTicketV3('tenant', { ...command, policyRevision: 'stale' })).resolves.toBeNull();
      expect(await events.countDocuments()).toBe(0);
      expect(await audits.countDocuments({ action: 'ticket.open' })).toBe(0);
      expect(await outbox.countDocuments()).toBe(0);
    });

    it('keeps a previously bound V2 task intact and refuses a second V3 opening for an incident', async () => {
      const v2 = await domain.assignStaffTaskV2('tenant', {
        decisionId: 'legacy-decision', opening, workflowId: command.workflowId, revision: command.policyRevision, ownerId: 'staff',
      });
      expect(v2).toMatchObject({ state: 'assigned', assigneeId: 'staff' });
      await expect(domain.openGenericTicketV3('tenant', command)).rejects.toThrow('TICKET_OPEN_EVENT_CONFLICT');
      const second = { ...opening, sourceActionableId: 'different-source-action' };
      jest.mocked(readAlertsGenericIncidentTaskOpening).mockResolvedValue({ ...owner, opening: second });
      await expect(domain.openGenericTicketV3('tenant', { ...command, opening: second })).rejects.toThrow('TICKET_OPEN_EVENT_CONFLICT');
      expect(await events.countDocuments()).toBe(1);
      expect(await audits.countDocuments({ action: 'ticket.open' })).toBe(0);
      expect(await outbox.countDocuments({ eventType: 'operations.ledger.ticket.transition.v3' })).toBe(0);
    });
  });

  describe('V3 Alerts acknowledgement receipts', () => {
    const ack = {
      tenantId: 'tenant', siteId: 'site', registryId: 'camera', cameraId: 'camera', incidentId: 'ticket-incident',
      eventId: 'ticket-event', cycleId: 'ticket-cycle', actorId: 'staff', commandId: 'alerts-command',
      transitionId: 'alerts-transition', occurredAt: 1000,
    };
    const kind = 'operations-ledger-ticket-alert-ack-v3';
    let originalFlag: string | undefined;

    beforeEach(() => {
      originalFlag = process.env.TICKETING_GROUP_ROUTING_ENABLED;
      process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
    });
    afterEach(() => {
      if (originalFlag === undefined) delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
      else process.env.TICKETING_GROUP_ROUTING_ENABLED = originalFlag;
    });

    it('records one exact Alerts acknowledgement without assigning a ticket or emitting a task transition', async () => {
      await seedTicket();
      const outcomes = await Promise.all([
        domain.recordTicketAlertAcknowledgementV3('tenant', ack),
        domain.recordTicketAlertAcknowledgementV3('tenant', ack),
      ]);
      expect(outcomes).toEqual(Array(2).fill({ status: 'recorded', ...ack }));
      expect(await audits.countDocuments({ tenantId: 'tenant', entityType: kind })).toBe(1);
      expect(await audits.findOne({ tenantId: 'tenant', entityType: kind }).lean().exec())
        .toMatchObject({ actorId: 'staff', entityId: 'ticket-event', commandOutcome: outcomes[0] });
      expect(await events.findOne({ tenantId: 'tenant', id: ack.eventId }).select('+ticketV3').lean().exec())
        .toMatchObject({ version: 1, ticketV3: { cycleId: ack.cycleId, state: 'unclaimed', assigneeId: null } });
      expect(await outbox.countDocuments({ tenantId: 'tenant', eventId: ack.eventId })).toBe(0);
    });

    it('rejects foreign scope and stale cycles while keeping a recorded acknowledgement idempotent', async () => {
      await seedTicket();
      await expect(domain.recordTicketAlertAcknowledgementV3('foreign', ack)).resolves.toBeNull();
      for (const field of ['siteId', 'registryId', 'cameraId', 'incidentId', 'eventId', 'cycleId'] as const) {
        await expect(domain.recordTicketAlertAcknowledgementV3('tenant', { ...ack, [field]: 'other' })).resolves.toBeNull();
      }
      expect(await audits.countDocuments({ entityType: kind })).toBe(0);
      const first = await domain.recordTicketAlertAcknowledgementV3('tenant', ack);
      await expect(domain.recordTicketAlertAcknowledgementV3('tenant', { ...ack, actorId: 'other' }))
        .rejects.toThrow('TICKET_ALERT_ACK_COMMAND_CONFLICT');
      await events.updateOne({ tenantId: 'tenant', id: ack.eventId }, { $set: { 'ticketV3.cycleId': 'new-cycle' } });
      await expect(domain.recordTicketAlertAcknowledgementV3('tenant', ack)).resolves.toEqual(first);
      await expect(domain.recordTicketAlertAcknowledgementV3('tenant', { ...ack, commandId: 'other-command' })).resolves.toBeNull();
      expect(await audits.countDocuments({ entityType: kind })).toBe(1);
    });

    it('keeps Alerts acknowledgement dormant by default and refuses a purged tenant fence', async () => {
      await seedTicket();
      delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
      await expect(domain.recordTicketAlertAcknowledgementV3('tenant', ack)).resolves.toBeNull();
      process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
      await connection.model(OperationsAlertTriageTenantFenceEntity.name)
        .updateOne({ _id: 'tenant' }, { $set: { purgedAt: new Date() } });
      await expect(domain.recordTicketAlertAcknowledgementV3('tenant', ack)).resolves.toBeNull();
      expect(await audits.countDocuments({ entityType: kind })).toBe(0);
    });
  });

  describe('V3 routing area owner fact', () => {
    const scope = { tenantId: 'tenant', siteId: 'site', areaId: 'area', registryId: 'camera' };
    const write = { tenantId: scope.tenantId, actorId: 'operator', actorRole: 'supervisor', allowedCameraIds: ['camera'],
      body: { id: scope.areaId, siteId: scope.siteId, cameraIds: ['camera'] } };
    let originalFlag: string | undefined;
    beforeEach(() => {
      originalFlag = process.env.TICKETING_GROUP_ROUTING_ENABLED;
      process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
    });
    afterEach(() => {
      if (originalFlag === undefined) delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
      else process.env.TICKETING_GROUP_ROUTING_ENABLED = originalFlag;
    });

    async function addMapping(id = 'mapping', registryId = 'camera') {
      return mappings.create({ id, tenantId: scope.tenantId, siteId: scope.siteId, areaId: scope.areaId,
        cameraId: 'camera', enabled: true, role: 'inside_area', drawingRef: { registryId } });
    }

    it('issues an exact routing revision only on an authorized active area save and reissues it safely', async () => {
      await addMapping();
      const saved = await domain.upsertArea(write);
      expect(saved).not.toHaveProperty('ticketingRoutingV3');
      const current = await domain.readTicketingRoutingAreaFactV3({ ...scope, expectedRevision: null });
      expect(current).toMatchObject({ ...scope, active: true, registryIds: ['camera'], revision: expect.stringMatching(/^ledger-area:/) });
      await expect(domain.readTicketingRoutingAreaFactV3({ ...scope, expectedRevision: current!.revision })).resolves.toEqual(current);
      await expect(domain.readTicketingRoutingAreaFactV3({ ...scope, registryId: 'other', expectedRevision: null })).resolves.toBeNull();
      await expect(domain.readTicketingRoutingAreaFactV3({ ...scope, siteId: 'other', expectedRevision: null })).resolves.toBeNull();
      await domain.upsertArea({ ...write, body: { ...write.body, name: 'Renamed area' } });
      await expect(domain.readTicketingRoutingAreaFactV3({ ...scope, expectedRevision: current!.revision })).resolves.toEqual(current);
      await mappings.updateOne({ tenantId: scope.tenantId, id: 'mapping' }, { $set: { id: 'replacement-mapping' } });
      await domain.upsertArea(write);
      await expect(domain.readTicketingRoutingAreaFactV3({ ...scope, expectedRevision: current!.revision })).resolves.toBeNull();
      expect((await domain.readTicketingRoutingAreaFactV3({ ...scope, expectedRevision: null }))?.revision).not.toBe(current!.revision);
    });

    it('holds legacy areas and disagreement after a mapping change without disrupting ordinary saves', async () => {
      await addMapping();
      delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
      await expect(domain.upsertArea(write)).resolves.toMatchObject({ id: scope.areaId });
      process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
      await expect(domain.readTicketingRoutingAreaFactV3({ ...scope, expectedRevision: null })).resolves.toBeNull();
      await domain.upsertArea(write);
      const current = await domain.readTicketingRoutingAreaFactV3({ ...scope, expectedRevision: null });
      expect(current).not.toBeNull();
      await mappings.updateOne({ tenantId: scope.tenantId, id: 'mapping' }, { $set: { enabled: false } });
      await expect(domain.readTicketingRoutingAreaFactV3({ ...scope, expectedRevision: current!.revision })).resolves.toBeNull();
      await expect(domain.upsertArea(write)).resolves.toMatchObject({ id: scope.areaId });
      expect(await areas.findOne({ tenantId: scope.tenantId, id: scope.areaId }).select('+ticketingRoutingV3').lean())
        .not.toHaveProperty('ticketingRoutingV3');
    });

    it('holds ambiguous and noncanonical active mapping rows without issuing an area revision', async () => {
      await addMapping('first', 'foreign-camera');
      await domain.upsertArea(write);
      await expect(domain.readTicketingRoutingAreaFactV3({ ...scope, expectedRevision: null })).resolves.toBeNull();
      await mappings.updateOne({ tenantId: scope.tenantId, id: 'first' }, { $set: { 'drawingRef.registryId': 'camera' } });
      await addMapping('ambiguous');
      await domain.upsertArea(write);
      await expect(domain.readTicketingRoutingAreaFactV3({ ...scope, expectedRevision: null })).resolves.toBeNull();
    });
  });

  describe('V3 routing area create owner', () => {
    const input = { tenantId: 'tenant', id: 'routing-area', siteId: 'site-a', name: 'Entrance', registryId: 'cam-a',
      actorId: 'operator-a', actorRole: 'admin' };
    const fact = { tenantId: input.tenantId, siteId: input.siteId, areaId: input.id, registryId: input.registryId };
    let originalFlag: string | undefined;
    let originalTenant: string | undefined;
    beforeEach(() => {
      originalFlag = process.env.TICKETING_GROUP_ROUTING_ENABLED;
      originalTenant = process.env.TICKETING_STAFF_GROUPS_TENANT_ID;
      process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
      process.env.TICKETING_STAFF_GROUPS_TENANT_ID = input.tenantId;
    });
    afterEach(() => {
      if (originalFlag === undefined) delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
      else process.env.TICKETING_GROUP_ROUTING_ENABLED = originalFlag;
      if (originalTenant === undefined) delete process.env.TICKETING_STAFF_GROUPS_TENANT_ID;
      else process.env.TICKETING_STAFF_GROUPS_TENANT_ID = originalTenant;
    });
    async function enableSite() {
      await settings.updateOne({ tenantId: input.tenantId }, { $set: { enabledSiteIds: [input.siteId] } });
      await connection.model(OperationsAlertTriageTenantFenceEntity.name).create({ _id: input.tenantId, version: 0 });
    }

    it('creates an attested area and one exact camera mapping with one concurrent winner', async () => {
      await enableSite();
      const shuffled = await Promise.allSettled([domain.createTicketingRoutingAreaV3(input),
        domain.createTicketingRoutingAreaV3({ ...input, id: 'competing-area' })]);
      const winner = shuffled.find(result => result.status === 'fulfilled');
      expect(winner?.status).toBe('fulfilled');
      if (!winner || winner.status !== 'fulfilled') throw new Error('Expected routing area winner');
      const stored = winner.value;
      const loser = shuffled.find(result => result.status === 'rejected');
      expect(loser?.reason).toMatchObject({ status: 409, message: 'TICKETING_ROUTING_AREA_CONFLICT' });
      expect(stored).toEqual({ id: expect.any(String), siteId: input.siteId, name: input.name, cameraIds: ['cam-a'],
        enabled: true, routingRevision: expect.stringMatching(/^ledger-area:/) });
      expect(await mappings.find({ tenantId: input.tenantId }).lean()).toEqual([expect.objectContaining({
        siteId: input.siteId, areaId: stored.id, cameraId: 'cam-a', enabled: true, drawingRef: { registryId: 'cam-a' },
      })]);
      await expect(domain.readTicketingRoutingAreaFactV3({ ...fact, areaId: stored.id, expectedRevision: stored.routingRevision }))
        .resolves.toMatchObject({ ...fact, areaId: stored.id, active: true, registryIds: ['cam-a'], revision: stored.routingRevision });
      await expect(domain.createTicketingRoutingAreaV3({ ...input, id: stored.id, registryId: 'cam-b' }))
        .rejects.toMatchObject({ status: 409, message: 'TICKETING_ROUTING_AREA_CONFLICT' });
      expect(await areas.countDocuments({ tenantId: input.tenantId })).toBe(1);
      expect(await audits.countDocuments({ tenantId: input.tenantId, entityId: stored.id, actorId: input.actorId })).toBe(1);
    });

    it('returns only verified routing areas whose entire camera cohort is authorized', async () => {
      await enableSite();
      const saved = await domain.createTicketingRoutingAreaV3(input);
      const scope = { tenantId: input.tenantId, siteId: input.siteId, registryId: input.registryId, allowedCameraIds: ['cam-a'] };
      const identity = { tenantId: input.tenantId, siteId: input.siteId, id: input.id, name: input.name };
      await expect(domain.listTicketingRoutingAreasV3(scope)).resolves.toEqual([{
        ...identity, ticketingRoutingV3: { revision: saved.routingRevision, registryIds: ['cam-a'] },
      }]);
      const ordinary = await domain.listAreas(scope);
      expect(ordinary).toHaveLength(1);
      expect(ordinary[0]).not.toHaveProperty('ticketingRoutingV3');
      await expect(domain.listTicketingRoutingAreasV3({ ...scope, tenantId: 'foreign' })).resolves.toEqual([]);
      await expect(domain.listTicketingRoutingAreasV3({ ...scope, siteId: 'foreign' })).resolves.toEqual([]);
      await expect(domain.listTicketingRoutingAreasV3({ ...scope, allowedCameraIds: ['cam-b'] })).resolves.toEqual([]);

      await mappings.create({ tenantId: input.tenantId, siteId: input.siteId, id: 'second-camera',
        areaId: input.id, cameraId: 'cam-b', role: 'primary', drawingRef: { registryId: 'cam-b' }, enabled: true });
      await expect(domain.listTicketingRoutingAreasV3(scope)).resolves.toEqual([]);
      const fullScope = { ...scope, allowedCameraIds: ['cam-a', 'cam-b'] };
      await domain.upsertArea({ ...fullScope, actorId: input.actorId, actorRole: input.actorRole,
        body: { id: input.id, siteId: input.siteId, name: input.name, cameraIds: fullScope.allowedCameraIds } });
      await expect(domain.listTicketingRoutingAreasV3(scope)).resolves.toEqual([]);
      await expect(domain.listTicketingRoutingAreasV3(fullScope)).resolves.toEqual([{
        ...identity, ticketingRoutingV3: { revision: expect.stringMatching(/^ledger-area:/), registryIds: ['cam-a', 'cam-b'] },
      }]);
      delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
      await expect(domain.listTicketingRoutingAreasV3(fullScope)).resolves.toEqual([]);
    });

    it('holds disabled, foreign and unfenced routing area creates without leaving state', async () => {
      await expect(domain.createTicketingRoutingAreaV3(input)).rejects.toMatchObject({ status: 403 });
      await enableSite();
      await expect(domain.createTicketingRoutingAreaV3({ ...input, siteId: 'foreign' })).rejects.toMatchObject({ status: 403 });
      await expect(domain.createTicketingRoutingAreaV3({ ...input, tenantId: 'foreign' })).rejects.toMatchObject({ status: 403 });
      await settings.updateOne({ tenantId: input.tenantId }, { $set: { enabled: false } });
      await expect(domain.createTicketingRoutingAreaV3(input)).rejects.toMatchObject({ status: 403 });
      expect(await areas.countDocuments({})).toBe(0);
      expect(await mappings.countDocuments({})).toBe(0);
      expect(await audits.countDocuments({})).toBe(0);
    });

    it('rolls back the exact routing area and mapping when the audit cannot commit', async () => {
      await enableSite();
      const failure = jest.spyOn(audits, 'create').mockRejectedValueOnce(new Error('fixture_area_audit_failure'));
      try {
        await expect(domain.createTicketingRoutingAreaV3(input)).rejects.toThrow('fixture_area_audit_failure');
        expect(await areas.countDocuments({})).toBe(0);
        expect(await mappings.countDocuments({})).toBe(0);
        await expect(domain.readTicketingRoutingAreaFactV3({ ...fact, expectedRevision: null })).resolves.toBeNull();
      } finally { failure.mockRestore(); }
    });
  });

  describe('V3 routing workflow owner fact', () => {
    async function seedRoutingWorkflowRecheck() {
      const { authority, closurePolicy, workflowScope } = await seedTicketClosure('attended', {
        evidenceKinds: { resolve: [], verify: [] },
      });
      await areas.create({ tenantId: authority.tenantId, siteId: authority.siteId, id: 'area',
        name: 'fixture area', areaType: 'custom', enabled: true });
      await mappings.create({ tenantId: authority.tenantId, siteId: authority.siteId, id: 'fixture-mapping', areaId: 'area',
        cameraId: authority.registryId, role: 'overview', drawingRef: { id: 'fixture' }, enabled: true });
      const cut = { tenantId: authority.tenantId, siteId: authority.siteId, areaId: 'area',
        workflowId: authority.workflowId, workflowRevision: authority.policyRevision, registryIds: [authority.registryId] };
      return { cut, closurePolicy, workflowScope };
    }

    it('returns a scoped Ledger workflow fact for the exact V3 routing publish revision', async () => {
      const { cut, workflowScope } = await seedRoutingWorkflowRecheck();
      await expect(domain.readTicketingRoutingWorkflowFactV3(cut)).resolves.toEqual({
        tenantId: cut.tenantId, siteId: cut.siteId, id: cut.workflowId, revision: cut.workflowRevision, active: true,
      });
      for (const changed of [
        { tenantId: 'other' }, { siteId: 'site-b' }, { areaId: 'area-b' }, { workflowId: 'other' },
        { workflowRevision: 'retired' }, { registryIds: [] }, { registryIds: ['camera', 'camera'] },
        { active: true }, { areaRevision: 'caller-asserted-revision' },
      ]) {
        await expect(domain.readTicketingRoutingWorkflowFactV3({ ...cut, ...changed })).resolves.toBeNull();
      }
      await settings.updateOne({ tenantId: cut.tenantId }, { $set: { enabledSiteIds: ['site-b'] } });
      await expect(domain.readTicketingRoutingWorkflowFactV3(cut)).resolves.toBeNull();
      expect(await workflows.findOne(workflowScope).lean()).toMatchObject({ policyFence: 0 });
      expect(await outbox.countDocuments({ tenantId: cut.tenantId })).toBe(0);
    });

    it('rechecks the full current area camera set before accepting a V3 routing workflow', async () => {
      const { cut, workflowScope } = await seedRoutingWorkflowRecheck();
      await expect(domain.readTicketingRoutingWorkflowFactV3(cut)).resolves.toMatchObject({ active: true });
      await mappings.create({ tenantId: cut.tenantId, siteId: cut.siteId, areaId: cut.areaId, id: 'new-drawing',
        cameraId: 'camera-new', role: 'overview', drawingRef: { id: 'fixture' }, enabled: true });
      await expect(domain.readTicketingRoutingWorkflowFactV3(cut)).resolves.toBeNull();
      const full = { ...cut, registryIds: [...cut.registryIds, 'camera-new'] };
      await expect(domain.readTicketingRoutingWorkflowFactV3(full)).resolves.toBeNull();
      await workflows.updateOne(workflowScope, { $addToSet: { cameraIds: 'camera-new' } });
      await expect(domain.readTicketingRoutingWorkflowFactV3(full)).resolves.toMatchObject({ active: true });
      await areas.updateOne({ tenantId: cut.tenantId, siteId: cut.siteId, id: cut.areaId }, { $set: { enabled: false } });
      await expect(domain.readTicketingRoutingWorkflowFactV3(full)).resolves.toBeNull();
    });

    it('holds V3 routing workflow readiness for missing closure policy or required verification roles', async () => {
      const { cut, closurePolicy, workflowScope } = await seedRoutingWorkflowRecheck();
      await workflows.updateOne(workflowScope, { $unset: { ticketClosurePolicyV3: 1 } });
      await expect(domain.readTicketingRoutingWorkflowFactV3(cut)).resolves.toBeNull();
      await workflows.updateOne(workflowScope, { $set: {
        ticketClosurePolicyV3: { ...closurePolicy, workflowRevision: 'retired' },
      } });
      await expect(domain.readTicketingRoutingWorkflowFactV3(cut)).resolves.toBeNull();
      await workflows.updateOne(workflowScope, { $set: { ticketClosurePolicyV3: closurePolicy, 'policy.transitionRoles.verify': [] } });
      await expect(domain.readTicketingRoutingWorkflowFactV3(cut)).resolves.toBeNull();
      await workflows.updateOne(workflowScope, { $set: {
        ticketClosurePolicyV3: { ...closurePolicy, verification: { required: false, requireDistinctActor: false } },
      } });
      await expect(domain.readTicketingRoutingWorkflowFactV3(cut)).resolves.toMatchObject({ active: true });
      await workflows.updateOne(workflowScope, { $unset: { 'policy.acceptanceDueMs': 1 } });
      await expect(domain.readTicketingRoutingWorkflowFactV3(cut)).resolves.toBeNull();
    });

  });

  async function seedTicketAcceptanceEligibility() {
    const { authority, command } = await seedTicket();
    const identity = { tenantId: authority.tenantId, eventId: command.eventId, cycleId: command.cycleId, eventVersion: 1 };
    const member = (principalId: string, isLead = false) => ({
      principalId, label: 'Staff member', enabled: true, onDuty: true, isLead,
      cameraAuthorized: true, hasRequiredTaskRoles: true,
    });
    const group = {
      available: true, groupId: authority.groupId, rev: authority.groupRevision, groupName: 'Fixture group',
      leadPrincipalId: 'staff-a', supervisorPrincipalId: 'supervisor-a',
      escalationPolicy: { onUnattended: 'auto_assign_round_robin', maxAutoReassignAttempts: 2 },
      members: [member('staff-c'), member('staff-a', true), { ...member('staff-b'), onDuty: false }],
    };
    const request = {
      groupId: authority.groupId, siteId: authority.siteId, registryId: authority.registryId,
      areaId: 'area', workflowId: authority.workflowId, policyRevision: authority.policyRevision, requiredRoleIds: ['supervisor'],
    };
    const history = {
      ...identity, groupId: authority.groupId, groupRevision: authority.groupRevision,
      priorAutomaticAssigneeIds: [] as string[], supervisorEscalated: false, roundRobinAfterPrincipalId: null as string | null,
    };
    const cut = {
      ...identity, acceptanceDueAt: 1000, sweepAsOf: 1000, eligibility: { tenantId: identity.tenantId, request, result: group }, history,
    };
    return { authority, command, cut, group, request, history, member };
  }

  it('counts the full authorized site even when a ticket page holds only one row', async () => {
    const { authority, command } = await seedTicket();
    const { tenantId, siteId, registryId } = authority;
    const first = await events.findOne({ tenantId, id: command.eventId }).select('+ticketV3').lean();
    if (!first?.ticketV3) throw new Error('Ticket fixture did not persist');
    await areas.create({ tenantId, siteId, id: 'area', name: 'fixture area', areaType: 'custom', enabled: true });
    await mappings.create({ tenantId, siteId, id: 'fixture-mapping', areaId: 'area', cameraId: registryId,
      role: 'overview', drawingRef: { id: 'fixture' }, enabled: true });
    for (const [id, camera] of [['ticket-two', registryId], ['ticket-outside', 'camera-outside']]) {
      await seed(id);
      await events.updateOne({ tenantId, id }, { $set: {
        registryId: camera, cameraId: camera, sourceEventIds: [id],
        ticketV3: { ...first.ticketV3, sourceEventId: id, cycleId: id, incidentId: id, openingAlertId: id },
      } });
    }
    const scope = { tenantId, expiresAt: Date.now() + 60_000, sites: [
      { siteId, label: 'Fixture site', areas: [{ areaId: 'area', registryIds: [registryId] }] },
    ] };
    const query = { level: 'site', siteId, from: 0, to: 5000, state: 'all', limit: 1 };
    await expect(domain.listCommandTowerSiteTicketsV3(scope, query)).resolves.toEqual({
      status: 'sites', tenantId, query, sites: [
        { siteId, label: 'Fixture site', total: 2, unattended: 2, sla_breached: 2,
          in_progress: 0, pending_verify: 0, resolved: 0 },
      ],
    });
    await expect(domain.listCommandTowerSiteTicketsV3(scope, { ...query, siteId: 'other-site' })).resolves.toBeNull();
    await expect(domain.listCommandTowerSiteTicketsV3(scope, { ...query, level: 'tickets' }))
      .resolves.toMatchObject({ status: 'tickets', tickets: [expect.any(Object)], nextCursor: expect.any(String) });

    const { _id, ...row } = first;
    const extraTicket = (index: number) => {
      const id = 'summary-ticket-' + index;
      return {
        ...row, id, idempotencyKey: id, sourceEventIds: [id],
        ticketV3: { ...first.ticketV3, sourceEventId: id, cycleId: id, incidentId: id, openingAlertId: id },
      };
    };
    await events.collection.insertMany(Array.from({ length: 498 }, (_, index) => extraTicket(index)));
    await expect(domain.listCommandTowerSiteTicketsV3(scope, query)).resolves.toMatchObject({
      status: 'sites', sites: [{ siteId, total: 500, unattended: 500, sla_breached: 500 }],
    });
    await events.collection.insertOne(extraTicket(498));
    await expect(domain.listCommandTowerSiteTicketsV3(scope, query)).resolves.toBeNull();
    await expect(domain.listCommandTowerSiteTicketsV3(scope, { ...query, level: 'tickets' })).resolves.toBeNull();
  });

  it('plans a deterministic V3 round-robin assignment only when its pinned deadline is due', async () => {
    const { cut, group, history, member } = await seedTicketAcceptanceEligibility();
    const result = { ...group, members: [
      ...group.members, { ...member('staff-b1'), enabled: false }, { ...member('staff-b2'), cameraAuthorized: false },
      { ...member('staff-b3'), hasRequiredTaskRoles: false },
    ] };
    const eligibility = { ...cut.eligibility, result };
    await expect(domain.planTicketAcceptanceEscalationV3({ ...cut, eligibility, sweepAsOf: 999 })).resolves.toBeNull();
    await expect(domain.planTicketAcceptanceEscalationV3({
      ...cut, eligibility, history: { ...history, roundRobinAfterPrincipalId: 'staff-a' },
    })).resolves.toEqual({ kind: 'auto_assign', assigneeId: 'staff-c', attempt: 1, roundRobinAfterPrincipalId: 'staff-c' });
    await expect(domain.planTicketAcceptanceEscalationV3({
      ...cut, eligibility, history: { ...history, roundRobinAfterPrincipalId: 'staff-c' },
    })).resolves.toEqual({ kind: 'auto_assign', assigneeId: 'staff-a', attempt: 1, roundRobinAfterPrincipalId: 'staff-a' });
    expect(await events.findOne({ tenantId: cut.tenantId, id: cut.eventId }).select('+ticketV3').lean())
      .toMatchObject({ version: 1, ticketV3: { state: 'unclaimed', assigneeId: null } });
    await events.updateOne({ tenantId: cut.tenantId, id: cut.eventId }, {
      $set: { 'ticketV3.state': 'assigned', 'ticketV3.assigneeId': 'staff-a' },
    });
    await expect(domain.planTicketAcceptanceEscalationV3({ ...cut, eligibility }))
      .resolves.toEqual({ kind: 'auto_assign', assigneeId: 'staff-c', attempt: 1, roundRobinAfterPrincipalId: 'staff-c' });
    expect(await audits.countDocuments({ entityId: cut.eventId })).toBe(0);
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(0);
  });

  it('caps V3 automatic reassignments at two distinct attempts and honors a lower group limit', async () => {
    const { cut, group, history, member } = await seedTicketAcceptanceEligibility();
    const result = {
      ...group, escalationPolicy: { ...group.escalationPolicy, maxAutoReassignAttempts: 5 },
      members: [...group.members, member('staff-d')],
    };
    const eligibility = { ...cut.eligibility, result };
    await expect(domain.planTicketAcceptanceEscalationV3({
      ...cut, eligibility, history: { ...history, priorAutomaticAssigneeIds: ['staff-a'] },
    })).resolves.toEqual({ kind: 'auto_assign', assigneeId: 'staff-c', attempt: 2, roundRobinAfterPrincipalId: 'staff-c' });
    const exhausted = { kind: 'supervisor_escalation', reason: 'automatic_limit', supervisorPrincipalId: 'supervisor-a' };
    await expect(domain.planTicketAcceptanceEscalationV3({
      ...cut, eligibility, history: { ...history, priorAutomaticAssigneeIds: ['staff-a', 'staff-c'] },
    })).resolves.toEqual(exhausted);
    await expect(domain.planTicketAcceptanceEscalationV3({
      ...cut,
      eligibility: { ...eligibility, result: { ...result, escalationPolicy: { ...result.escalationPolicy, maxAutoReassignAttempts: 1 } } },
      history: { ...history, priorAutomaticAssigneeIds: ['staff-a'] },
    })).resolves.toEqual(exhausted);
    await expect(domain.planTicketAcceptanceEscalationV3({
      ...cut, eligibility, history: { ...history, priorAutomaticAssigneeIds: ['staff-a', 'staff-a'] },
    })).resolves.toBeNull();
  });

  it('plans immediate V3 supervisor escalation for proved zero eligible members only', async () => {
    const { cut, group, history } = await seedTicketAcceptanceEligibility();
    const result = { ...group, members: [], supervisorPrincipalId: undefined };
    const empty = { ...cut, sweepAsOf: 999, eligibility: { ...cut.eligibility, result } };
    await expect(domain.planTicketAcceptanceEscalationV3(empty)).resolves.toEqual({
      kind: 'supervisor_escalation', reason: 'no_eligible_members', supervisorPrincipalId: null,
    });
    await expect(domain.planTicketAcceptanceEscalationV3({
      ...empty, history: { ...history, supervisorEscalated: true },
    })).resolves.toBeNull();
    await expect(domain.planTicketAcceptanceEscalationV3({
      ...empty, eligibility: { ...empty.eligibility, result: { available: false } },
    })).resolves.toBeNull();
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(0);
  });

  it('holds V3 escalation for stale scope cycle deadline and prior history', async () => {
    const { cut, group, request, history, authority, command } = await seedTicketAcceptanceEligibility();
    for (const changed of [
      { tenantId: 'other-tenant' }, { cycleId: 'other-cycle' }, { eventVersion: 2 }, { acceptanceDueAt: 999 },
      { history: { ...history, cycleId: 'earlier-cycle' } },
      { eligibility: { ...cut.eligibility, result: { ...group, rev: group.rev + 1 } },
        history: { ...history, groupRevision: history.groupRevision + 1 } },
      ...[{ siteId: 'other-site' }, { registryId: 'other-camera' }, { areaId: 'other-area' },
        { workflowId: 'other-workflow' }, { policyRevision: 'old-policy' }, { requiredRoleIds: ['other-role'] }]
        .map(scope => ({ eligibility: { ...cut.eligibility, request: { ...request, ...scope } } })),
    ]) {
      await expect(domain.planTicketAcceptanceEscalationV3({ ...cut, ...changed })).resolves.toBeNull();
    }
    const tenantFence = connection.model(OperationsAlertTriageTenantFenceEntity.name);
    await tenantFence.updateOne({ _id: cut.tenantId }, { $set: { purgedAt: new Date() } });
    await expect(domain.planTicketAcceptanceEscalationV3(cut)).resolves.toBeNull();
    await tenantFence.updateOne({ _id: cut.tenantId }, { $unset: { purgedAt: 1 } });
    await domain.executeTicketActionV3(authority, command);
    await expect(domain.planTicketAcceptanceEscalationV3(cut)).resolves.toBeNull();
    expect(await audits.countDocuments({ entityId: cut.eventId })).toBe(1);
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(1);
  });

  it('respects configured V3 lead and supervisor policies within the same group', async () => {
    const { cut, group } = await seedTicketAcceptanceEligibility();
    const result = (onUnattended: string) => ({ ...group, escalationPolicy: { ...group.escalationPolicy, onUnattended } });
    const withGroup = (snapshot: typeof group) => ({ ...cut, eligibility: { ...cut.eligibility, result: snapshot } });
    const lead = result('auto_assign_lead');
    await expect(domain.planTicketAcceptanceEscalationV3(withGroup(lead))).resolves.toEqual({
      kind: 'auto_assign', assigneeId: 'staff-a', attempt: 1,
    });
    await expect(domain.planTicketAcceptanceEscalationV3(withGroup({
      ...lead, members: lead.members.filter(member => !member.isLead),
    }))).resolves.toMatchObject({ kind: 'supervisor_escalation', reason: 'no_untried_member' });
    await expect(domain.planTicketAcceptanceEscalationV3(withGroup(result('notify_supervisor')))).resolves.toMatchObject({
      kind: 'supervisor_escalation', reason: 'group_policy',
    });
  });

  it('commits one V3 automatic escalation receipt across parallel repeated commands', async () => {
    const { cut } = await seedTicketAcceptanceEligibility();
    const results = await Promise.all(Array.from({ length: 6 }, () => domain.commitTicketAcceptanceEscalationV3(cut)));
    const first = results[0];
    expect(first).toMatchObject({
      decision: { kind: 'auto_assign', assigneeId: 'staff-a', attempt: 1, roundRobinAfterPrincipalId: 'staff-a' },
      transition: { action: 'assign', state: 'assigned', assigneeId: 'staff-a', cycleId: cut.cycleId, eventVersion: 2 },
    });
    for (const result of results) expect(result).toEqual(first);
    await expect(domain.commitTicketAcceptanceEscalationV3({ ...cut, sweepAsOf: 2000 })).resolves.toEqual(first);
    await expect(domain.commitTicketAcceptanceEscalationV3({ ...cut, acceptanceDueAt: 999 }))
      .rejects.toThrow('TICKET_COMMAND_CONFLICT');
    const stored = await events.findOne({ tenantId: cut.tenantId, id: cut.eventId }).select('+ticketV3').lean().orFail().exec();
    expect(stored).toMatchObject({
      version: 2, ticketV3: { state: 'assigned', assigneeId: 'staff-a', acceptanceDueAt: first!.transition.occurredAt + 5000 },
    });
    expect(await audits.countDocuments({ entityId: cut.eventId })).toBe(1);
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(1);
    expect(await outbox.findOne({ eventId: cut.eventId }).lean()).toMatchObject({ envelope: first!.transition });
  }, 30000);

  it('serializes the owner round-robin cursor across due tickets without advancing it on retries', async () => {
    const { cut } = await seedTicketAcceptanceEligibility();
    const seeded = await events.findOne({ id: cut.eventId, tenantId: cut.tenantId }).select('+ticketV3').lean().orFail().exec();
    const nextCut = async (eventId: string, groupRevision = cut.history.groupRevision) => {
      const cycleId = eventId + '-cycle';
      await seed(eventId);
      await events.updateOne({ tenantId: cut.tenantId, id: eventId }, { $set: {
        registryId: seeded.registryId, sourceEventIds: seeded.sourceEventIds,
        ticketV3: { ...seeded.ticketV3, cycleId, staffGroupRevision: groupRevision },
      } }).exec();
      return {
        ...cut, eventId, cycleId, history: { ...cut.history, eventId, cycleId, groupRevision },
        eligibility: { ...cut.eligibility, result: { ...cut.eligibility.result, rev: groupRevision } },
      };
    };
    const other = await nextCut('second-due-ticket');
    const both = [ { ...cut, history: { ...cut.history, roundRobinAfterPrincipalId: 'staff-a' } }, other ];
    const committed = await Promise.all(both.map(input => domain.commitTicketAcceptanceEscalationV3(input)));
    expect(committed.map(result => result?.transition.assigneeId).sort()).toEqual(['staff-a', 'staff-c']);
    for (const [index, input] of both.entries()) {
      await expect(domain.commitTicketAcceptanceEscalationV3(input)).resolves.toEqual(committed[index]);
    }
    const rows = await audits.find({ action: 'ticket.acceptance_escalation' }).sort({ ticketRotationSequence: 1 }).lean().exec();
    expect(rows.map(row => row.ticketRotationSequence)).toEqual([1, 2]);
    for (const row of rows) expect(await outbox.countDocuments({ eventId: row.entityId })).toBe(1);
    const separate = await nextCut('new-group-revision', cut.history.groupRevision + 1);
    await expect(domain.commitTicketAcceptanceEscalationV3(separate))
      .resolves.toMatchObject({ decision: { assigneeId: 'staff-a' } });
    await expect(audits.findOne({ entityId: separate.eventId }).lean().exec()).resolves.toMatchObject({ ticketRotationSequence: 1 });
  }, 30000);

  it('holds an unversioned old rotation head instead of restarting the same group', async () => {
    const { cut } = await seedTicketAcceptanceEligibility();
    const first = await domain.commitTicketAcceptanceEscalationV3(cut);
    expect(first?.transition.assigneeId).toBe('staff-a');
    await audits.updateOne({ tenantId: cut.tenantId, entityId: cut.eventId, action: 'ticket.acceptance_escalation' },
      { $unset: { ticketRotationSequence: 1 } }).exec();
    await events.updateOne({ tenantId: cut.tenantId, id: cut.eventId, version: 2 },
      { $set: { 'ticketV3.acceptanceDueAt': cut.acceptanceDueAt } }).exec();
    const next = { ...cut, eventVersion: 2,
      history: { ...cut.history, eventVersion: 2, priorAutomaticAssigneeIds: ['staff-a'] } };
    await expect(domain.commitTicketAcceptanceEscalationV3(next)).resolves.toBeNull();
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(1);
  });

  it('counts only committed V3 automatic attempts and persists one exhausted supervisor outcome', async () => {
    const { cut, group, member } = await seedTicketAcceptanceEligibility();
    const result = { ...group, escalationPolicy: { ...group.escalationPolicy, maxAutoReassignAttempts: 5 },
      members: [...group.members, member('staff-d')] };
    const eligibility = { ...cut.eligibility, result };
    const advance = async (eventVersion: number, attempted: string[]) => {
      await events.updateOne({ tenantId: cut.tenantId, id: cut.eventId, version: eventVersion }, {
        $set: { 'ticketV3.acceptanceDueAt': cut.acceptanceDueAt },
      });
      return {
        ...cut, eventVersion, eligibility,
        history: { ...cut.history, eventVersion, priorAutomaticAssigneeIds: attempted,
          roundRobinAfterPrincipalId: attempted[attempted.length - 1] ?? null },
      };
    };
    await expect(domain.commitTicketAcceptanceEscalationV3({
      ...cut, eligibility, history: { ...cut.history, priorAutomaticAssigneeIds: ['fabricated-attempt'] },
    })).resolves.toBeNull();
    const first = await domain.commitTicketAcceptanceEscalationV3({ ...cut, eligibility });
    expect(first).toMatchObject({ decision: { kind: 'auto_assign', assigneeId: 'staff-a', attempt: 1 } });
    const secondCut = await advance(2, ['staff-a']);
    const second = await domain.commitTicketAcceptanceEscalationV3(secondCut);
    expect(second).toMatchObject({ decision: { kind: 'auto_assign', assigneeId: 'staff-c', attempt: 2 } });
    const exhausted = await advance(3, ['staff-a', 'staff-c']);
    await expect(domain.commitTicketAcceptanceEscalationV3({
      ...exhausted, history: { ...exhausted.history, priorAutomaticAssigneeIds: ['staff-a'] },
    })).resolves.toBeNull();
    const supervisor = await domain.commitTicketAcceptanceEscalationV3(exhausted);
    expect(supervisor).toMatchObject({
      decision: { kind: 'supervisor_escalation', reason: 'automatic_limit', supervisorPrincipalId: 'supervisor-a' },
      transition: { action: 'escalate', escalationLevel: 3, state: 'assigned', assigneeId: 'staff-c', eventVersion: 4 },
    });
    await expect(domain.commitTicketAcceptanceEscalationV3(exhausted)).resolves.toEqual(supervisor);
    await expect(domain.commitTicketAcceptanceEscalationV3(secondCut)).resolves.toEqual(second);
    await expect(domain.commitTicketAcceptanceEscalationV3({
      ...exhausted, eventVersion: 4, history: { ...exhausted.history, eventVersion: 4 },
    })).resolves.toBeNull();
    const stored = await events.findOne({ tenantId: cut.tenantId, id: cut.eventId }).select('+ticketV3').lean().orFail().exec();
    expect(stored).toMatchObject({ version: 4, ticketV3: { assigneeId: 'staff-c' } });
    expect(stored.ticketV3).not.toHaveProperty('acceptanceDueAt');
    expect(await audits.countDocuments({ entityId: cut.eventId })).toBe(3);
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(3);
  });

  it('commits one early V3 supervisor exception only for a proved empty group', async () => {
    const { cut, group, authority: { tenantId, siteId, registryId } } = await seedTicketAcceptanceEligibility();
    const sweepAsOf = Date.now(), acceptanceDueAt = sweepAsOf + 60000;
    await events.updateOne({ tenantId: cut.tenantId, id: cut.eventId }, { $set: { 'ticketV3.acceptanceDueAt': acceptanceDueAt } });
    const early = { ...cut, sweepAsOf, acceptanceDueAt };
    await expect(domain.commitTicketAcceptanceEscalationV3(early)).resolves.toBeNull();
    await expect(domain.commitTicketAcceptanceEscalationV3({
      ...early, eligibility: { ...early.eligibility, result: { available: false } },
    })).resolves.toBeNull();
    const proved = { ...early, eligibility: { ...early.eligibility,
      result: { ...group, members: [], supervisorPrincipalId: undefined } } };
    const [first, repeated] = await Promise.all([
      domain.commitTicketAcceptanceEscalationV3(proved), domain.commitTicketAcceptanceEscalationV3(proved),
    ]);
    expect(first).toMatchObject({
      decision: { kind: 'supervisor_escalation', reason: 'no_eligible_members', supervisorPrincipalId: null },
      transition: { action: 'escalate', escalationLevel: 1, state: 'unclaimed', assigneeId: null, eventVersion: 2 },
    });
    expect(repeated).toEqual(first);
    expect(await audits.findOne({ entityId: cut.eventId }).lean()).toMatchObject({
      reasonCode: 'no_eligible_members', commandOutcome: first,
    });
    const fact = await outbox.findOne({ eventId: cut.eventId }).lean();
    expect(fact).toMatchObject({ envelope: first!.transition });
    expect(fact?.envelope).not.toHaveProperty('supervisorPrincipalId');
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(1);

    const areaId = cut.eligibility.request.areaId;
    await areas.create({ tenantId, siteId, id: areaId, name: 'Fixture area', areaType: 'custom', enabled: true });
    await mappings.create({ tenantId, siteId, id: 'reason-mapping', areaId, cameraId: registryId,
      role: 'overview', drawingRef: { id: 'fixture' }, enabled: true });
    const scope = { tenantId, expiresAt: Date.now() + 60_000,
      sites: [{ siteId, label: 'Fixture site', areas: [{ areaId, registryIds: [registryId] }] }] };
    const { commandId, eventId, cycleId, incidentId, eventVersion } = first!.transition;
    const selection = { tenantId, siteId, registryId, eventId, cycleId, incidentId };
    await expect(domain.readCommandTowerTicketV3(scope, selection)).resolves.toMatchObject({
      timeline: [{ commandId, eventVersion, action: 'escalate' }],
      escalationReasons: [{ commandId, eventVersion, reason: 'no_eligible_members' }],
    });
    await audits.updateOne({ tenantId, commandId }, { $set: { reasonCode: 'group_policy' } });
    const inconsistent = await domain.readCommandTowerTicketV3(scope, selection);
    expect(inconsistent).toMatchObject({ timeline: [{ commandId, eventVersion, action: 'escalate' }] });
    expect(inconsistent).not.toHaveProperty('escalationReasons');
  });

  it('rolls back V3 escalation state and audit if its outbox write fails', async () => {
    const { cut } = await seedTicketAcceptanceEligibility();
    const failOutbox = jest.spyOn(outbox, 'create').mockRejectedValueOnce(new Error('fixture_outbox_failure'));
    try {
      await expect(domain.commitTicketAcceptanceEscalationV3(cut)).rejects.toThrow('fixture_outbox_failure');
    } finally {
      failOutbox.mockRestore();
    }
    const stored = await events.findOne({ tenantId: cut.tenantId, id: cut.eventId }).select('+ticketV3').lean();
    expect(stored).toMatchObject({ version: 1, ticketV3: { state: 'unclaimed', acceptanceDueAt: cut.acceptanceDueAt } });
    expect(await audits.countDocuments({ entityId: cut.eventId })).toBe(0);
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(0);
    await expect(domain.commitTicketAcceptanceEscalationV3(cut)).resolves.toMatchObject({
      decision: { kind: 'auto_assign', attempt: 1 }, transition: { eventVersion: 2 },
    });
    await expect(audits.findOne({ entityId: cut.eventId }).lean().exec()).resolves.toMatchObject({ ticketRotationSequence: 1 });
  });

  it('keeps the shared acceptance sweep V3 path off without both approved authorities', async () => {
    const { cut } = await seedTicketAcceptanceEligibility();
    const input = { tenantId: cut.tenantId, limit: 2 };
    const ready = jest.fn().mockResolvedValue(true);
    const readDueCuts = jest.fn(async (scope: { sweepAsOf: number }) => [{ ...cut, sweepAsOf: scope.sweepAsOf }]);
    const candidates = { readDueCuts };
    const effects = { isReady: ready };
    await expect(domain.runAcceptanceDueTasks(input)).resolves.toEqual({ scanned: 0, emitted: 0 });
    await expect(domain.runAcceptanceDueTasks({ ...input, ticketV3: { enabled: false, candidates, effects } }))
      .resolves.toEqual({ scanned: 0, emitted: 0 });
    for (const ticketV3 of [{ enabled: true, candidates }, { enabled: true, effects }]) {
      await expect(domain.runAcceptanceDueTasks({ ...input, ticketV3 })).resolves.toEqual({
        scanned: 0, emitted: 0, ticketV3: { scanned: 0, confirmed: 0, reconciliationPending: true },
      });
    }
    ready.mockResolvedValueOnce(false);
    await expect(domain.runAcceptanceDueTasks({ ...input, ticketV3: { enabled: true, candidates, effects } })).resolves.toMatchObject({
      ticketV3: { scanned: 0, confirmed: 0, reconciliationPending: true },
    });
    expect(readDueCuts).not.toHaveBeenCalled();
    ready.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(domain.runAcceptanceDueTasks({ ...input, ticketV3: { enabled: true, candidates, effects } })).resolves.toMatchObject({
      ticketV3: { scanned: 0, confirmed: 0, reconciliationPending: true },
    });
    expect(readDueCuts).toHaveBeenCalledTimes(1);
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(0);
    expect(await audits.countDocuments({ entityId: cut.eventId })).toBe(0);
  });

  it('rejects a whole V3 acceptance page with foreign duplicated or stale inputs before any commit', async () => {
    const { cut } = await seedTicketAcceptanceEligibility();
    const readDueCuts = jest.fn();
    const ticketV3 = { enabled: true, candidates: { readDueCuts }, effects: { isReady: jest.fn().mockResolvedValue(true) } };
    const input = { tenantId: cut.tenantId, limit: 2, ticketV3 };
    for (const invalid of [
      (valid: typeof cut) => [{ ...valid, eventId: 'other-event', tenantId: 'other-tenant' }],
      (valid: typeof cut) => [{ ...valid, eventId: 'other-event', eligibility: { ...valid.eligibility, tenantId: 'other-tenant' } }],
      (valid: typeof cut) => [{ ...valid, eventId: 'other-event', sweepAsOf: valid.sweepAsOf + 1 }],
      (valid: typeof cut) => [valid],
      (valid: typeof cut) => [valid, valid],
    ]) {
      readDueCuts.mockImplementationOnce(async (scope: { tenantId: string; limit: number; sweepAsOf: number }) => {
        expect(Object.isFrozen(scope)).toBe(true);
        expect(scope).toMatchObject({ tenantId: cut.tenantId, limit: 2 });
        const valid = { ...cut, sweepAsOf: scope.sweepAsOf };
        return [valid, ...invalid(valid)];
      });
      await expect(domain.runAcceptanceDueTasks(input)).resolves.toMatchObject({
        ticketV3: { scanned: 0, confirmed: 0, reconciliationPending: true },
      });
    }
    expect(readDueCuts).toHaveBeenCalledTimes(5);
    expect(await events.findOne({ tenantId: cut.tenantId, id: cut.eventId }).select('+ticketV3').lean())
      .toMatchObject({ version: cut.eventVersion, ticketV3: { state: 'unclaimed' } });
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(0);
  });

  it('preserves the legacy acceptance fact while the same sweep processes a scoped V3 ticket', async () => {
    const { cut } = await seedTicketAcceptanceEligibility();
    await settings.updateOne({ tenantId: cut.tenantId }, { $set: { taskPolicy: { ...policy, acceptanceDueMs: 5000 } } });
    const dueAt = new Date(1000);
    await seed('legacy-acceptance', {
      state: 'assigned', assigneeId: 'legacy-staff', policyRevision: 'current', cycleId: 'legacy-cycle',
      acceptanceDueAt: dueAt, nextAcceptanceCheckAt: dueAt,
    });
    const ticketV3 = {
      enabled: true,
      effects: { isReady: jest.fn().mockResolvedValue(true) },
      candidates: { readDueCuts: jest.fn(async (scope: { sweepAsOf: number }) => [{ ...cut, sweepAsOf: scope.sweepAsOf }]) },
    };
    const scheduler = new OperationsLedgerService(domain, ticketV3);
    await (scheduler as unknown as { runDueBatch(): Promise<void> }).runDueBatch();
    await scheduler.onModuleDestroy();
    expect(ticketV3.candidates.readDueCuts).toHaveBeenCalledWith({
      tenantId: cut.tenantId, limit: 10, sweepAsOf: expect.any(Number),
    });
    expect(await outbox.findOne({ eventId: 'legacy-acceptance' }).lean()).toMatchObject({
      eventType: 'operations.ledger.task.acceptance-overdue.v1',
      envelope: { taskCycleId: 'legacy-cycle', assigneeId: 'legacy-staff' },
    });
    expect(await outbox.findOne({ eventId: cut.eventId }).lean()).toMatchObject({
      eventType: 'operations.ledger.ticket.transition.v3',
      envelope: { cycleId: cut.cycleId, action: 'assign', assigneeId: 'staff-a' },
    });
    expect(await outbox.countDocuments({ tenantId: cut.tenantId })).toBe(2);
  });

  it('reconciles one V3 acceptance receipt across parallel invocations of the existing sweep', async () => {
    const { cut } = await seedTicketAcceptanceEligibility();
    const ticketV3 = {
      enabled: true,
      effects: { isReady: jest.fn().mockResolvedValue(true) },
      candidates: { readDueCuts: jest.fn(async (scope: { sweepAsOf: number }) => [{ ...cut, sweepAsOf: scope.sweepAsOf }]) },
    };
    const input = { tenantId: cut.tenantId, limit: 1, ticketV3 };
    const [first, repeated] = await Promise.all([domain.runAcceptanceDueTasks(input), domain.runAcceptanceDueTasks(input)]);
    expect(first).toEqual({ scanned: 0, emitted: 0, ticketV3: { scanned: 1, confirmed: 1, reconciliationPending: false } });
    expect(repeated).toEqual(first);
    expect(await events.findOne({ tenantId: cut.tenantId, id: cut.eventId }).select('+ticketV3').lean())
      .toMatchObject({ version: 2, ticketV3: { state: 'assigned', assigneeId: 'staff-a' } });
    expect(await audits.countDocuments({ entityId: cut.eventId })).toBe(1);
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(1);
  });

  it('commits an eligible V3 cut while leaving an unresolved page visible for reconciliation', async () => {
    const { cut } = await seedTicketAcceptanceEligibility();
    const candidates = { readDueCuts: jest.fn(async (scope: { sweepAsOf: number }) => ({
      cuts: [{ ...cut, sweepAsOf: scope.sweepAsOf }], reconciliationPending: true,
    })) };
    const effects = { isReady: jest.fn().mockResolvedValue(true) };
    await expect(domain.runAcceptanceDueTasks({
      tenantId: cut.tenantId, limit: 2, ticketV3: { enabled: true, candidates, effects },
    })).resolves.toEqual({ scanned: 0, emitted: 0, ticketV3: {
      scanned: 1, confirmed: 1, reconciliationPending: true,
    } });
    expect(effects.isReady).toHaveBeenCalledTimes(2);
    expect(await audits.countDocuments({ entityId: cut.eventId, action: 'ticket.acceptance_escalation' })).toBe(1);
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(1);
  });

  it('rolls back an expired scheduled eligibility cut after the scheduler hands it to the owner', async () => {
    const { cut } = await seedTicketAcceptanceEligibility();
    const commit = domain.commitTicketAcceptanceEscalationV3.bind(domain);
    const clock = jest.spyOn(Date, 'now');
    const writer = jest.spyOn(domain, 'commitTicketAcceptanceEscalationV3')
      .mockImplementationOnce((raw, expiresAt) => {
        clock.mockReturnValue(expiresAt!);
        return commit(raw, expiresAt);
      });
    try {
      await expect(domain.runAcceptanceDueTasks({ tenantId: cut.tenantId, limit: 1, ticketV3: {
        enabled: true,
        effects: { isReady: async () => true },
        candidates: { readDueCuts: async ({ sweepAsOf }) => [{ ...cut, sweepAsOf }] },
      } })).resolves.toMatchObject({ ticketV3: { scanned: 1, confirmed: 0, reconciliationPending: true } });
    } finally {
      clock.mockRestore();
      writer.mockRestore();
    }
    expect(await events.findOne({ tenantId: cut.tenantId, id: cut.eventId }).lean()).toMatchObject({ version: 1 });
    expect(await audits.countDocuments({ entityId: cut.eventId })).toBe(0);
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(0);
  });

  it('continues the V3 sweep and surfaces a corrupt legacy cursor', async () => {
    const { cut } = await seedTicketAcceptanceEligibility();
    await settings.updateOne({ tenantId: cut.tenantId }, { $set: { taskAcceptanceCursorVersion: -1 } });
    await expect(domain.runAcceptanceDueTasks({ tenantId: cut.tenantId, limit: 1, ticketV3: {
      enabled: true,
      effects: { isReady: async () => true },
      candidates: { readDueCuts: async ({ sweepAsOf }) => [{ ...cut, sweepAsOf }] },
    } })).resolves.toMatchObject({
      reconciliationPending: true,
      ticketV3: { scanned: 1, confirmed: 1, reconciliationPending: false },
    });
    expect(await audits.countDocuments({ entityId: cut.eventId, action: 'ticket.acceptance_escalation' })).toBe(1);
  });

  it('holds a V3 sweep cut when a human claim commits during eligibility resolution', async () => {
    const { cut, authority, command } = await seedTicketAcceptanceEligibility();
    const readDueCuts = jest.fn(async (scope: { sweepAsOf: number }) => {
      await expect(domain.executeTicketActionV3(authority, command)).resolves.toMatchObject({ state: 'accepted' });
      return [{ ...cut, sweepAsOf: scope.sweepAsOf }];
    });
    const ticketV3 = { enabled: true, effects: { isReady: jest.fn().mockResolvedValue(true) }, candidates: { readDueCuts } };
    await expect(domain.runAcceptanceDueTasks({ tenantId: cut.tenantId, limit: 1, ticketV3 })).resolves.toEqual({
      scanned: 0, emitted: 0, ticketV3: { scanned: 1, confirmed: 0, reconciliationPending: true },
    });
    expect(await events.findOne({ tenantId: cut.tenantId, id: cut.eventId }).select('+ticketV3').lean())
      .toMatchObject({ version: 2, ticketV3: { state: 'accepted', assigneeId: authority.actorId } });
    expect(await outbox.findOne({ eventId: cut.eventId }).lean()).toMatchObject({ envelope: { action: 'claim' } });
    expect(await outbox.countDocuments({ eventId: cut.eventId })).toBe(1);
    expect(await audits.countDocuments({ entityId: cut.eventId, action: 'ticket.acceptance_escalation' })).toBe(0);
  });

  async function seedTicketClosure(state: 'accepted' | 'attended' | 'resolved' = 'attended', {
    evidenceKinds = { resolve: ['recordingId'], verify: ['recordingId'] },
    verificationRequired = true,
  }: { evidenceKinds?: TicketingWorkflowClosurePolicyV3['evidenceKinds']; verificationRequired?: boolean } = {}) {
    const { authority, command } = await seedTicket('supervisor', {
      resolve: ['responder-role'], verify: ['verification-supervisor-role'],
    });
    const workflowScope = { tenantId: authority.tenantId, workflowId: authority.workflowId };
    const closurePolicy: TicketingWorkflowClosurePolicyV3 = {
      schemaVersion: 'ticketingWorkflowClosureV3', ...workflowScope, workflowRevision: authority.policyRevision, evidenceKinds,
      verification: verificationRequired
        ? { required: true, requireDistinctActor: true }
        : { required: false, requireDistinctActor: false },
    };
    await workflows.updateOne(workflowScope, { $set: { ticketClosurePolicyV3: closurePolicy } });
    await events.updateOne({ tenantId: 'tenant', id: command.eventId }, { $set: {
      'ticketV3.state': state, 'ticketV3.assigneeId': 'staff', 'ticketV3.attendanceDueAt': 2000,
      'ticketV3.verificationRequired': verificationRequired,
    } });
    const resolve = {
      ...command, action: 'resolve', commandId: 'ticket-resolve', reasonCode: 'genuine_resolved',
      note: 'Door secured', evidenceRefs: { recordingId: 'recording' },
    };
    const verify = {
      ...command, action: 'verify', commandId: 'ticket-verify', expectedVersion: 2,
      evidenceRefs: { recordingId: 'recording' },
    };
    return {
      authority,
      closurePolicy,
      workflowScope,
      resolver: { ...authority, actorRole: 'responder-role', action: 'resolve' as const },
      verifier: { ...authority, actorId: 'independent-supervisor', actorRole: 'verification-supervisor-role', action: 'verify' as const },
      resolve,
      verify,
    };
  }

  it.each(['low', 'medium', 'high'])('resolves an attended %s V3 ticket in one step under its pinned policy', async severity => {
    const { resolver, verifier, resolve, verify } = await seedTicketClosure('attended', { verificationRequired: false });
    await events.updateOne({ tenantId: 'tenant', id: resolve.eventId }, { $set: {
      'ticketV3.severity': severity,
    } });
    const resolved = await domain.closeTicketV3(resolver, resolve);
    expect(resolved).toMatchObject({ state: 'resolved', severity, eventVersion: 2, assigneeId: resolver.actorId });
    await expect(domain.closeTicketV3(resolver, resolve)).resolves.toEqual(resolved);
    await expect(domain.closeTicketV3(verifier, verify)).rejects.toThrow('TICKET_TRANSITION_CONFLICT');
    const stored = await events.findOne({ tenantId: 'tenant', id: resolve.eventId }).select('+ticketV3').lean().orFail().exec();
    expect(stored).toMatchObject({ version: 2, priority: 'medium', ticketV3: { state: 'resolved', verificationRequired: false } });
    expect(stored.ticketV3).not.toHaveProperty('acceptanceDueAt');
    expect(stored.ticketV3).not.toHaveProperty('attendanceDueAt');
    expect(await audits.countDocuments({ entityId: resolve.eventId })).toBe(1);
    expect(await outbox.countDocuments({ eventId: resolve.eventId })).toBe(1);
  });

  it('links only recording evidence covering the original alert and keeps opening evidence intact', async () => {
    const { resolver, resolve } = await seedTicketClosure('attended', { verificationRequired: false });
    const occurredAt = new Date(1000);
    const query = { tenantId: 'tenant', id: resolve.eventId };
    const opening = { snapshotObjectId: 'original-snapshot' };
    await events.updateOne(query, { $set: { sourceKind: 'generic_alert', occurredAt, evidenceRefs: opening } });
    const authority = { ...resolver, incidentId: 'ticket-incident' };
    await expect(domain.closeTicketV3(authority, resolve)).rejects.toThrow('TICKET_EVIDENCE_INVALID');
    await expect(domain.closeTicketV3({ ...authority, recordingLink: { id: 'recording', from: 990, to: 1000 } }, resolve))
      .rejects.toThrow('TICKET_EVIDENCE_INVALID');
    await expect(domain.closeTicketV3({ ...authority, recordingLink: { id: 'foreign', from: 990, to: 1010 } }, resolve))
      .rejects.toThrow('TICKET_EVIDENCE_INVALID');
    const linked = await domain.closeTicketV3({ ...authority, recordingLink: { id: 'recording', from: 1000, to: 1010 } }, resolve);
    expect(linked).toMatchObject({ eventVersion: 2, eventId: resolve.eventId, state: 'resolved' });
    await expect(domain.closeTicketV3(authority, resolve)).resolves.toEqual(linked);
    expect(await events.findOne(query).lean().exec()).toMatchObject({ evidenceRefs: opening, closureRecordingId: 'recording' });
    expect(await audits.countDocuments({ entityId: resolve.eventId })).toBe(1);
    expect(await outbox.countDocuments({ eventId: resolve.eventId })).toBe(1);
  });

  it('commits explicit attendance before resolve and independent verification with one receipt per version', async () => {
    const { authority, resolver, verifier, resolve, verify } = await seedTicketClosure('accepted');
    const { tenantId, siteId, registryId, actorId } = authority;
    const incidentId = 'ticket-incident';
    const attend = { eventId: resolve.eventId, cycleId: resolve.cycleId, commandId: 'ticket-attend', action: 'attend',
      expectedVersion: 1, evidenceRefs: { recordingId: 'recording' } };
    const attendee = { ...authority, incidentId, action: 'attend' as const };
    const scope = { tenantId, siteId, registryId, actorId };
    const target = { incidentId, eventId: attend.eventId, cycleId: attend.cycleId, expectedVersion: attend.expectedVersion };
    const request = { action: 'attend' as const, commandId: attend.commandId };
    const groupRouting = process.env.TICKETING_GROUP_ROUTING_ENABLED;
    process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
    try {
      await expect(domain.readTicketActionFactsV3(scope, target, request)).resolves.toMatchObject({
        action: 'attend', state: 'accepted', actionRoleIds: ['supervisor'], evidenceRefs: { recordingId: 'recording' },
        evidenceRequired: false, verificationRequired: true,
      });
      await expect(domain.readTicketActionFactsV3({ ...scope, actorId: 'other' }, target, request)).resolves.toBeNull();
      await expect(domain.closeTicketV3({ ...attendee, actorId: 'other' }, attend)).resolves.toBeNull();
      await expect(domain.closeTicketV3({ ...attendee, actorRole: 'other' }, attend)).resolves.toBeNull();
      await expect(domain.closeTicketV3({ ...attendee, incidentId: 'other' }, attend)).resolves.toBeNull();
      await expect(domain.closeTicketV3(attendee, { ...attend, evidenceRefs: { recordingId: 'other' } }))
        .rejects.toThrow('TICKET_EVIDENCE_INVALID');
      await expect(domain.closeTicketV3({ ...resolver, incidentId }, resolve)).rejects.toThrow('TICKET_TRANSITION_CONFLICT');

      const [attended, replayedAttendance] = await Promise.all([
        domain.closeTicketV3(attendee, attend), domain.closeTicketV3(attendee, attend),
      ]);
      expect(attended).toMatchObject({ action: 'attend', state: 'attended', eventVersion: 2, assigneeId: actorId });
      expect(replayedAttendance).toEqual(attended);
      await expect(domain.closeTicketV3(attendee, attend)).resolves.toEqual(attended);
      const stored = await events.findOne({ tenantId, id: attend.eventId }).select('+ticketV3').lean().orFail().exec();
      expect(stored.ticketV3).not.toHaveProperty('attendanceDueAt');
      await expect(domain.readTicketActionFactsV3(scope, target, request)).resolves.toMatchObject({ receiptVersion: 2 });

      const closeCommands = [{ ...resolve, expectedVersion: 2 }, { ...resolve, expectedVersion: 2, commandId: 'other-close' }];
      const closed = await Promise.allSettled(closeCommands.map(command => domain.closeTicketV3({ ...resolver, incidentId }, command)));
      const winningClose = closed.findIndex(result => result.status === 'fulfilled');
      expect(closed[winningClose]).toMatchObject({ status: 'fulfilled',
        value: { action: 'resolve', state: 'resolved', eventVersion: 3, assigneeId: actorId } });
      expect(closed[1 - winningClose]).toMatchObject({ status: 'rejected', reason: { message: 'TICKET_VERSION_CONFLICT' } });
      await expect(domain.closeTicketV3({ ...resolver, incidentId }, closeCommands[winningClose]))
        .resolves.toMatchObject({ commandId: closeCommands[winningClose].commandId, eventVersion: 3 });
      await expect(domain.closeTicketV3({ ...verifier, incidentId, actorId }, { ...verify, expectedVersion: 3 })).resolves.toBeNull();
      const verifyCommands = [{ ...verify, expectedVersion: 3 }, { ...verify, expectedVersion: 3, commandId: 'other-verify' }];
      const verified = await Promise.allSettled(verifyCommands.map(command => domain.closeTicketV3({ ...verifier, incidentId }, command)));
      const winningVerify = verified.findIndex(result => result.status === 'fulfilled');
      expect(verified[winningVerify]).toMatchObject({ status: 'fulfilled',
        value: { action: 'verify', state: 'verified', eventVersion: 4, actorId: verifier.actorId } });
      expect(verified[1 - winningVerify]).toMatchObject({ status: 'rejected', reason: { message: 'TICKET_VERSION_CONFLICT' } });
      await expect(domain.closeTicketV3({ ...verifier, incidentId }, verifyCommands[winningVerify]))
        .resolves.toMatchObject({ commandId: verifyCommands[winningVerify].commandId, eventVersion: 4 });
      expect(await audits.countDocuments({ tenantId, entityId: attend.eventId })).toBe(3);
      expect(await outbox.countDocuments({ tenantId, eventId: attend.eventId })).toBe(3);
    } finally {
      if (groupRouting === undefined) delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
      else process.env.TICKETING_GROUP_ROUTING_ENABLED = groupRouting;
    }
  });

  it('qualifies Critical V3 verification with a separate scoped supervisor and an exact resolution receipt', async () => {
    const { authority, resolver, verifier, resolve, verify } = await seedTicketClosure();
    await expect(domain.executeTicketActionV3(authority, resolve)).rejects.toThrow('TICKET_ACTION_NOT_SUPPORTED');
    await expect(domain.closeTicketV3(verifier, resolve)).rejects.toThrow('TICKET_ACTION_NOT_SUPPORTED');
    for (const foreign of [{ tenantId: 'other' }, { siteId: 'other' }, { registryId: 'other' }, { groupRevision: 1 },
      { workflowId: 'other' }, { policyRevision: 'stale' }, { actorRole: 'supervisor' }, { actorId: 'other-staff' }]) {
      await expect(domain.closeTicketV3({ ...resolver, ...foreign }, resolve)).resolves.toBeNull();
    }
    await expect(domain.closeTicketV3(resolver, { ...resolve, cycleId: 'other' })).rejects.toThrow('TICKET_CYCLE_CONFLICT');
    await expect(domain.closeTicketV3(resolver, { ...resolve, evidenceRefs: {} })).rejects.toThrow('TICKET_EVIDENCE_REQUIRED');
    await expect(domain.closeTicketV3(resolver, { ...resolve, evidenceRefs: { recordingId: 'other' } }))
      .rejects.toThrow('TICKET_EVIDENCE_INVALID');
    await expect(domain.closeTicketV3(resolver, { ...resolve, evidenceRefs: { snapshotObjectId: 'snapshot' } }))
      .rejects.toThrow('TICKET_EVIDENCE_INVALID');
    expect(await audits.countDocuments({ entityId: resolve.eventId })).toBe(0);
    expect(await outbox.countDocuments({ eventId: resolve.eventId })).toBe(0);
    await expect(domain.closeTicketV3(resolver, resolve)).resolves.toMatchObject({ state: 'resolved', severity: 'critical' });
    await expect(domain.closeTicketV3(resolver, { ...resolve, note: 'Different resolution' })).rejects.toThrow('TICKET_COMMAND_CONFLICT');
    await expect(domain.closeTicketV3({ ...verifier, actorId: resolver.actorId }, verify)).resolves.toBeNull();
    await expect(domain.closeTicketV3({ ...verifier, actorRole: 'responder-role' }, verify)).resolves.toBeNull();
    await expect(domain.closeTicketV3(verifier, { ...verify, expectedVersion: 1 })).rejects.toThrow('TICKET_VERSION_CONFLICT');
    await expect(domain.closeTicketV3(verifier, { ...verify, reasonCode: resolve.reasonCode }))
      .rejects.toThrow('TICKET_ACTION_NOT_SUPPORTED');
    expect(await audits.countDocuments({ entityId: resolve.eventId })).toBe(1);
    expect(await outbox.countDocuments({ eventId: resolve.eventId })).toBe(1);
    const verified = await domain.closeTicketV3(verifier, verify);
    expect(verified).toMatchObject({ state: 'verified', actorId: verifier.actorId, eventVersion: 3, assigneeId: resolver.actorId });
    await expect(domain.closeTicketV3(verifier, verify)).resolves.toEqual(verified);
    await expect(domain.closeTicketV3(resolver, resolve)).resolves.toMatchObject({ state: 'resolved', eventVersion: 2 });
    expect(await audits.findOne({ commandId: resolve.commandId }).lean()).toMatchObject({
      action: 'ticket.resolve', actorId: resolver.actorId, reasonCode: resolve.reasonCode, note: resolve.note,
      evidenceRefs: resolve.evidenceRefs,
    });
    expect(await audits.findOne({ commandId: verify.commandId }).lean()).toMatchObject({
      action: 'ticket.verify', actorId: verifier.actorId, evidenceRefs: verify.evidenceRefs,
    });
    const facts = await outbox.find({ eventId: resolve.eventId }).lean().exec();
    expect(facts).toHaveLength(2);
    for (const fact of facts) {
      expect(fact.envelope).not.toHaveProperty('reasonCode');
      expect(fact.envelope).not.toHaveProperty('note');
      expect(fact.envelope).not.toHaveProperty('evidenceRefs');
    }
    expect(await audits.countDocuments({ entityId: resolve.eventId })).toBe(2);
  });

  it('denies early V3 resolution and a resolved ticket without its exact audit receipt', async () => {
    const { resolver, verifier, resolve, verify } = await seedTicketClosure('accepted');
    await expect(domain.closeTicketV3(resolver, resolve)).rejects.toThrow('TICKET_TRANSITION_CONFLICT');
    await events.updateOne({ tenantId: 'tenant', id: resolve.eventId }, { $set: {
      version: 2, 'ticketV3.state': 'resolved',
    } });
    await expect(domain.closeTicketV3(verifier, verify)).rejects.toThrow('TICKET_RESOLUTION_UNAVAILABLE');
    expect(await audits.countDocuments({ entityId: resolve.eventId })).toBe(0);
    expect(await outbox.countDocuments({ eventId: resolve.eventId })).toBe(0);
    expect(await workflows.findOne({ tenantId: 'tenant', workflowId: resolver.workflowId }).lean())
      .toMatchObject({ policyFence: 0 });
  });

  it('rolls back V3 resolution and its fact when the audit write fails', async () => {
    const { resolver, resolve } = await seedTicketClosure();
    const actorId = 'fixture-audit-failure';
    await events.updateOne({ tenantId: 'tenant', id: resolve.eventId }, { $set: { 'ticketV3.assigneeId': actorId } });
    await expect(domain.closeTicketV3({ ...resolver, actorId }, resolve)).rejects.toThrow('fixture_audit_failure');
    expect(await events.findOne({ tenantId: 'tenant', id: resolve.eventId }).select('+ticketV3').lean())
      .toMatchObject({ version: 1, ticketV3: { state: 'attended' } });
    expect(await audits.countDocuments({ entityId: resolve.eventId })).toBe(0);
    expect(await outbox.countDocuments({ eventId: resolve.eventId })).toBe(0);
    expect(await workflows.findOne({ tenantId: 'tenant', workflowId: resolver.workflowId }).lean())
      .toMatchObject({ policyFence: 0 });
  });

  it('allows evidence-free V3 Resolve and Verify with explicit matching empty lists', async () => {
    const { resolver, verifier, resolve, verify, workflowScope } = await seedTicketClosure('attended', {
      evidenceKinds: { resolve: [], verify: [] },
    });
    expect(await workflows.findOne(workflowScope).lean()).not.toHaveProperty('ticketClosurePolicyV3');
    await expect(domain.closeTicketV3(resolver, resolve)).rejects.toThrow('TICKET_EVIDENCE_INVALID');
    const { evidenceRefs: _resolveRefs, ...resolveWithoutEvidence } = resolve;
    const { evidenceRefs: _verifyRefs, ...verifyWithoutEvidence } = verify;
    await expect(domain.closeTicketV3(resolver, resolveWithoutEvidence)).resolves.toMatchObject({
      state: 'resolved', severity: 'critical', eventVersion: 2, actorId: resolver.actorId,
    });
    await expect(domain.closeTicketV3({ ...verifier, actorId: resolver.actorId }, verifyWithoutEvidence)).resolves.toBeNull();
    await expect(domain.closeTicketV3(verifier, verify)).rejects.toThrow('TICKET_EVIDENCE_INVALID');
    const verified = await domain.closeTicketV3(verifier, verifyWithoutEvidence);
    expect(verified).toMatchObject({ state: 'verified', eventVersion: 3, actorId: verifier.actorId });
    await expect(domain.closeTicketV3(verifier, verifyWithoutEvidence)).resolves.toEqual(verified);
    expect(await audits.countDocuments({ entityId: resolve.eventId })).toBe(2);
    expect(await outbox.countDocuments({ eventId: resolve.eventId })).toBe(2);
  });

  it('rejects missing stale or out-of-scope V3 closure policy before mutation', async () => {
    const { resolver, verifier, resolve, verify, closurePolicy, workflowScope } = await seedTicketClosure('attended', {
      evidenceKinds: { resolve: [], verify: [] },
    });
    const { evidenceRefs: _resolveRefs, ...resolveWithoutEvidence } = resolve;
    await workflows.updateOne(workflowScope, { $unset: { ticketClosurePolicyV3: 1 } });
    await expect(domain.closeTicketV3(resolver, resolveWithoutEvidence)).rejects.toThrow('TICKET_POLICY_UNAVAILABLE');
    for (const invalid of [
      { workflowRevision: 'retired-r0' },
      { workflowId: 'other-workflow' },
      { tenantId: 'other-tenant' },
      { evidenceKinds: { resolve: [] } },
      { verification: { required: false, requireDistinctActor: false } },
    ]) {
      await workflows.updateOne(workflowScope, { $set: { ticketClosurePolicyV3: { ...closurePolicy, ...invalid } } });
      await expect(domain.closeTicketV3(resolver, resolveWithoutEvidence)).rejects.toThrow('TICKET_POLICY_UNAVAILABLE');
    }
    expect(await events.findOne({ tenantId: resolver.tenantId, id: resolve.eventId }).select('+ticketV3').lean())
      .toMatchObject({ version: 1, ticketV3: { state: 'attended' } });
    expect(await audits.countDocuments({ entityId: resolve.eventId })).toBe(0);
    expect(await outbox.countDocuments({ eventId: resolve.eventId })).toBe(0);
    expect(await workflows.findOne(workflowScope).lean()).toMatchObject({ policyFence: 0 });

    await workflows.updateOne(workflowScope, { $set: { ticketClosurePolicyV3: closurePolicy } });
    await expect(domain.closeTicketV3(resolver, resolveWithoutEvidence)).resolves.toMatchObject({ state: 'resolved' });
    await workflows.updateOne(workflowScope, { $unset: { ticketClosurePolicyV3: 1 } });
    await expect(domain.closeTicketV3(verifier, verify)).rejects.toThrow('TICKET_POLICY_UNAVAILABLE');
    expect(await audits.countDocuments({ entityId: resolve.eventId })).toBe(1);
    expect(await outbox.countDocuments({ eventId: resolve.eventId })).toBe(1);
  });

  it('requires nonempty V3 Verify evidence after an evidence-free Resolve', async () => {
    const { resolver, verifier, resolve, verify } = await seedTicketClosure('attended', {
      evidenceKinds: { resolve: [], verify: ['recordingId'] },
    });
    const { evidenceRefs: _resolveRefs, ...resolveWithoutEvidence } = resolve;
    const { evidenceRefs: _verifyRefs, ...verifyWithoutEvidence } = verify;
    await expect(domain.closeTicketV3(resolver, resolveWithoutEvidence)).resolves.toMatchObject({ state: 'resolved' });
    await expect(domain.closeTicketV3(verifier, verifyWithoutEvidence)).rejects.toThrow('TICKET_EVIDENCE_REQUIRED');
    await expect(domain.closeTicketV3(verifier, { ...verify, evidenceRefs: { recordingId: 'other' } }))
      .rejects.toThrow('TICKET_EVIDENCE_INVALID');
    await expect(domain.closeTicketV3(verifier, verify)).resolves.toMatchObject({ state: 'verified' });
    expect(await audits.findOne({ commandId: verify.commandId }).lean()).toMatchObject({ evidenceRefs: verify.evidenceRefs });
    expect(await audits.countDocuments({ entityId: resolve.eventId })).toBe(2);
    expect(await outbox.countDocuments({ eventId: resolve.eventId })).toBe(2);
  });

  describe('V3 Claim/Release owner facts', () => {
    let previousRoutingFlag: string | undefined;
    beforeEach(() => {
      previousRoutingFlag = process.env.TICKETING_GROUP_ROUTING_ENABLED;
      process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
    });
    afterEach(() => {
      if (previousRoutingFlag === undefined) delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
      else process.env.TICKETING_GROUP_ROUTING_ENABLED = previousRoutingFlag;
    });

    async function prepare() {
      const { authority, command } = await seedTicket();
      const { tenantId, siteId, registryId, actorId } = authority;
      const { eventId, cycleId, expectedVersion } = command;
      return {
        authority, command, scope: { tenantId, siteId, registryId, actorId },
        target: { eventId, incidentId: 'ticket-incident', cycleId, expectedVersion },
      };
    }

    it('reads the current exact V3 action facts and holder without changing the tenant fence', async () => {
      const { authority, command, scope, target } = await prepare();
      const fences = connection.model(OperationsAlertTriageTenantFenceEntity.name);
      const fenceBefore = await fences.findById(scope.tenantId).lean().orFail().exec();
      await expect(domain.readTicketActionFactsV3(scope, target)).resolves.toEqual({
        ...scope, eventId: target.eventId, incidentId: target.incidentId, cycleId: target.cycleId, eventVersion: 1,
        areaId: 'area',
        groupId: authority.groupId, groupRevision: authority.groupRevision,
        workflowId: authority.workflowId, policyRevision: authority.policyRevision,
        state: 'unclaimed', assigneeId: null, acceptRoleIds: ['supervisor'],
      });
      expect(await fences.findById(scope.tenantId).lean().exec()).toEqual(fenceBefore);
      expect(await audits.countDocuments({ entityId: target.eventId })).toBe(0);
      expect(await outbox.countDocuments({ eventId: target.eventId })).toBe(0);

      await domain.executeTicketActionV3(authority, command);
      await expect(domain.readTicketActionFactsV3(scope, target)).resolves.toBeNull();
      await expect(domain.readTicketActionFactsV3(scope, { ...target, expectedVersion: 2 })).resolves.toMatchObject({
        eventVersion: 2, state: 'accepted', assigneeId: scope.actorId,
      });
    });

    it('refuses stale, foreign, disabled and purged V3 action fact targets', async () => {
      const { scope, target, authority } = await prepare();
      for (const foreign of [{ tenantId: 'other' }, { siteId: 'other' }, { registryId: 'other' }, { actorId: '' }]) {
        await expect(domain.readTicketActionFactsV3({ ...scope, ...foreign }, target)).resolves.toBeNull();
      }
      for (const stale of [{ eventId: 'other' }, { incidentId: 'other' }, { cycleId: 'other' }, { expectedVersion: 2 }, { tenantId: 'other' }]) {
        await expect(domain.readTicketActionFactsV3(scope, { ...target, ...stale })).resolves.toBeNull();
      }
      process.env.TICKETING_GROUP_ROUTING_ENABLED = 'false';
      await expect(domain.readTicketActionFactsV3(scope, target)).resolves.toBeNull();
      process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
      await settings.updateOne({ tenantId: scope.tenantId }, { $set: { enabledSiteIds: ['other'] } });
      await expect(domain.readTicketActionFactsV3(scope, target)).resolves.toBeNull();
      await settings.updateOne({ tenantId: scope.tenantId }, { $set: { enabledSiteIds: [scope.siteId] } });
      await workflows.updateOne({ tenantId: scope.tenantId, workflowId: authority.workflowId }, { $set: { 'policy.revision': 'other' } });
      await expect(domain.readTicketActionFactsV3(scope, target)).resolves.toBeNull();
      await workflows.updateOne({ tenantId: scope.tenantId, workflowId: authority.workflowId }, { $set: { 'policy.revision': authority.policyRevision } });
      const fences = connection.model(OperationsAlertTriageTenantFenceEntity.name);
      await fences.updateOne({ _id: scope.tenantId }, { $set: { purgedAt: new Date() } });
      await expect(domain.readTicketActionFactsV3(scope, target)).resolves.toBeNull();
      expect(await audits.countDocuments({ entityId: target.eventId })).toBe(0);
      expect(await outbox.countDocuments({ eventId: target.eventId })).toBe(0);
    });
  });

  it('commits exactly one V3 ticket claim and replays only the winner receipt', async () => {
    const { authority, command } = await seedTicket();
    const claims = Array.from({ length: 10 }, (_, index) => ({
      actor: { ...authority, actorId: 'staff-' + index }, body: { ...command, commandId: 'claim-' + index },
    }));
    const results = await Promise.allSettled(claims.map(({ actor, body }) => domain.executeTicketActionV3(actor, body)));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    for (const result of results) {
      if (result.status === 'rejected') expect(result.reason.message).toBe('TICKET_ALREADY_CLAIMED');
    }
    const winner = claims[results.findIndex(result => result.status === 'fulfilled')];
    const outcome = {
      eventType: 'operations.ledger.ticket.transition.v3', cycleId: 'ticket-cycle', eventVersion: 2, state: 'accepted',
      assigneeId: winner.actor.actorId, severity: 'critical', commandId: winner.body.commandId,
    };
    await expect(domain.executeTicketActionV3(winner.actor, winner.body)).resolves.toMatchObject(outcome);
    await expect(domain.executeTicketActionV3(winner.actor, { ...winner.body, note: 'different command body' }))
      .rejects.toThrow('TICKET_COMMAND_CONFLICT');
    const stored = await events.findOne({ tenantId: 'tenant', id: command.eventId }).select('+ticketV3').lean().orFail().exec();
    expect(stored).toMatchObject({ version: 2, priority: 'medium', ticketV3: { state: 'accepted', attendanceDueAt: expect.any(Number) } });
    expect(stored).not.toHaveProperty('task');
    expect(stored.ticketV3).not.toHaveProperty('acceptanceDueAt');
    expect(await audits.countDocuments({ entityId: command.eventId, action: 'ticket.claim' })).toBe(1);
    expect(await outbox.countDocuments({ eventId: command.eventId })).toBe(1);
    expect(await outbox.findOne({ eventId: command.eventId }).lean()).toMatchObject({ direction: 'outbound', status: 'pending', envelope: outcome });
  }, 30000);

  it('releases a V3 ticket only for its owner and rearms the acceptance deadline', async () => {
    const { authority, command } = await seedTicket();
    await expect(domain.executeTicketActionV3(authority, { ...command, cycleId: 'different-cycle' }))
      .rejects.toThrow('TICKET_CYCLE_CONFLICT');
    await expect(domain.executeTicketActionV3(authority, { ...command, expectedVersion: 2 }))
      .rejects.toThrow('TICKET_VERSION_CONFLICT');
    for (const foreign of [{ tenantId: 'other' }, { siteId: 'other' }, { registryId: 'other' }, { groupRevision: 1 }, { actorRole: 'other' }]) {
      await expect(domain.executeTicketActionV3({ ...authority, ...foreign }, command)).resolves.toBeNull();
    }
    await domain.executeTicketActionV3(authority, command);
    const release = { ...command, action: 'release', expectedVersion: 2, commandId: 'ticket-release' };
    await expect(domain.executeTicketActionV3({ ...authority, actorId: 'another-staff' }, release)).resolves.toBeNull();
    const [released, replayed] = await Promise.all([
      domain.executeTicketActionV3(authority, release), domain.executeTicketActionV3(authority, release),
    ]);
    expect(released).toMatchObject({ state: 'unclaimed', assigneeId: null, eventVersion: 3, cycleId: 'ticket-cycle' });
    expect(replayed).toEqual(released);
    await expect(domain.executeTicketActionV3(authority, release)).resolves.toEqual(released);
    const stored = await events.findOne({ tenantId: 'tenant', id: command.eventId }).select('+ticketV3').lean().orFail().exec();
    expect(stored.ticketV3?.acceptanceDueAt).toBe((stored.lastUpdatedAt?.getTime() ?? NaN) + 5000);
    expect(stored.ticketV3).not.toHaveProperty('attendanceDueAt');
    expect(await audits.findOne({ commandId: release.commandId }).lean()).toMatchObject({ action: 'ticket.release' });
    expect(await audits.countDocuments({ entityId: command.eventId })).toBe(2);
    expect(await outbox.countDocuments({ eventId: command.eventId })).toBe(2);
  });


  it('force-assigns an accepted V3 ticket once and preserves the operator reason', async () => {
    const { authority, command } = await seedTicket('operator-role');
    await domain.executeTicketActionV3(authority, command);
    const operator = {
      ...authority, actorId: 'operator', actorRole: 'operator-role',
      assignee: { principalId: 'staff-target', enabled: true, onDuty: true, cameraAuthorized: true, hasRequiredTaskRoles: true },
    };
    const force = {
      ...command, action: 'force_assign', commandId: 'ticket-force', expectedVersion: 2, assigneeId: operator.assignee.principalId,
      reasonCode: 'shift_handover', note: 'Hand over to the on-duty responder',
    };
    const [action, replayed] = await Promise.all([
      domain.forceAssignTicketV3(operator, force), domain.forceAssignTicketV3(operator, force),
    ]);
    expect(action).toMatchObject({
      eventType: 'operations.ledger.ticket.transition.v3', cycleId: command.cycleId, eventVersion: 3,
      actorId: 'operator', state: 'assigned', assigneeId: 'staff-target', severity: 'critical',
    });
    expect(replayed).toEqual(action);
    await expect(domain.forceAssignTicketV3(operator, force)).resolves.toEqual(action);
    await expect(domain.forceAssignTicketV3(operator, { ...force, reasonCode: 'skill_match' }))
      .rejects.toThrow('TICKET_COMMAND_CONFLICT');
    const stored = await events.findOne({ tenantId: 'tenant', id: command.eventId }).select('+ticketV3').lean().orFail().exec();
    expect(stored).toMatchObject({ version: 3, priority: 'medium', ticketV3: { assigneeId: 'staff-target', verificationRequired: true } });
    expect(stored.ticketV3?.acceptanceDueAt).toBe((stored.lastUpdatedAt?.getTime() ?? NaN) + 5000);
    expect(stored.ticketV3).not.toHaveProperty('attendanceDueAt');
    expect(stored).not.toHaveProperty('task');
    expect(await audits.countDocuments({ entityId: command.eventId, action: 'ticket.force_assign' })).toBe(1);
    expect(await audits.findOne({ commandId: force.commandId }).lean())
      .toMatchObject({ actorId: 'operator', reasonCode: force.reasonCode, note: force.note });
    const transition = await outbox.findOne({ eventId: command.eventId, 'envelope.commandId': force.commandId }).lean();
    expect(transition).toMatchObject({ status: 'pending', direction: 'outbound', envelope: action });
    expect(transition?.envelope).not.toHaveProperty('reasonCode');
    expect(await outbox.countDocuments({ eventId: command.eventId })).toBe(2);
  });

  it('denies V3 force assignment without exact operator and eligible target authority', async () => {
    const { authority, command } = await seedTicket('operator-role');
    const assignee = {
      principalId: 'staff-target', enabled: true, onDuty: true, cameraAuthorized: true, hasRequiredTaskRoles: true,
    };
    const operator = { ...authority, actorId: 'operator', actorRole: 'operator-role', assignee };
    const force = {
      ...command, action: 'force_assign', commandId: 'ticket-force-denied',
      assigneeId: assignee.principalId, reasonCode: 'unattended_takeover',
    };
    await expect(domain.executeTicketActionV3(authority, force)).rejects.toThrow('TICKET_ACTION_NOT_SUPPORTED');
    await expect(domain.forceAssignTicketV3({ ...operator, actorRole: 'supervisor' }, force)).resolves.toBeNull();
    await expect(domain.forceAssignTicketV3({ ...operator, registryId: 'other' }, force)).resolves.toBeNull();
    await expect(domain.forceAssignTicketV3({ ...operator, groupRevision: 1 }, force)).resolves.toBeNull();
    await expect(domain.forceAssignTicketV3(operator, { ...force, assigneeId: 'other' })).resolves.toBeNull();
    for (const field of ['enabled', 'onDuty', 'cameraAuthorized', 'hasRequiredTaskRoles'] as const) {
      await expect(domain.forceAssignTicketV3({ ...operator, assignee: { ...assignee, [field]: false } }, force)).resolves.toBeNull();
    }
    await expect(domain.forceAssignTicketV3(operator, { ...force, cycleId: 'stale-cycle' })).rejects.toThrow('TICKET_CYCLE_CONFLICT');
    await expect(domain.forceAssignTicketV3(operator, { ...force, expectedVersion: 2 })).rejects.toThrow('TICKET_VERSION_CONFLICT');
    await domain.executeTicketActionV3(authority, command);
    await events.updateOne({ tenantId: 'tenant', id: command.eventId }, { $set: { 'ticketV3.state': 'verified' } });
    await expect(domain.forceAssignTicketV3(operator, { ...force, expectedVersion: 2 }))
      .rejects.toThrow('TICKET_TRANSITION_CONFLICT');
    expect(await audits.countDocuments({ entityId: command.eventId })).toBe(1);
    expect(await outbox.countDocuments({ eventId: command.eventId })).toBe(1);
  });

  it('keeps V3 ticket data out of legacy task routes and rolls back fenced failures', async () => {
    const { authority, command } = await seedTicket();
    const legacy = { tenantId: 'tenant', eventId: command.eventId, actorId: 'staff', actorRole: 'supervisor', allowedCameraIds: ['camera'] };
    const visible = await domain.getException({ tenantId: 'tenant', exceptionId: command.eventId, allowedCameraIds: ['camera'] });
    expect(visible).toMatchObject({ id: command.eventId, priority: 'medium' });
    expect(visible).not.toHaveProperty('ticketV3');
    await expect(domain.taskCapabilities(legacy)).resolves.toBeNull();
    await expect(domain.reviewEvent({ ...legacy, status: 'reviewing' })).resolves.toBeNull();
    await expect(domain.taskAction({
      ...legacy, commandId: 'legacy-assign', expectedVersion: 1, action: 'assign', assigneeId: 'staff',
    })).resolves.toBeNull();
    await expect(domain.assignStaffTask('tenant', {
      decisionId: 'legacy-staff', registryId: 'camera', sourceEventId: 'ticket-source',
      workflowId: 'ticket-workflow', revision: 'ticket-r1', ownerId: 'staff',
    })).rejects.toThrow('LEDGER_TASK_ALREADY_EXISTS');

    await expect(domain.executeTicketActionV3({ ...authority, actorId: 'fixture-audit-failure' }, command))
      .rejects.toThrow('fixture_audit_failure');
    const current = await events.findOne({ tenantId: 'tenant', id: command.eventId }).select('+ticketV3').lean().orFail().exec();
    expect(current).toMatchObject({ version: 1, ticketV3: { state: 'unclaimed' } });

    await connection.model<OperationsAlertTriageTenantFenceEntity>(OperationsAlertTriageTenantFenceEntity.name)
      .updateOne({ _id: 'tenant' }, { $set: { purgedAt: new Date() } });
    await expect(domain.executeTicketActionV3(authority, command)).resolves.toBeNull();
    expect(await audits.countDocuments({ entityId: command.eventId })).toBe(0);
    expect(await outbox.countDocuments({ eventId: command.eventId })).toBe(0);
  });

  it('atomically binds a proven opening without triage and recovers the original receipt after task progression',async()=>{
    const configured={...policy,revision:'r1'};
    await domain.writeTaskPolicy({tenantId:'tenant',actorId:'admin',actorRole:'supervisor',commandId:'v2-policy',expectedRevision:null,workflowId:'north',name:'North',cameraIds:['camera'],allowedCameraIds:['camera'],policy:configured});
    await seed('v2-event');
    const opening={version:1 as const,tenantId:'tenant',incidentId:'incident',siteId:'site',registryId:'camera',ruleId:'alerts-rule',episodeId:'episode',openingAlertId:'alert',sourceEventId:'source',openedAt:'2026-01-01T00:00:00.000Z',openingHash:'a'.repeat(64),workspaceGeneration:1};
    jest.mocked(readAlertsIncidentTaskOpening).mockResolvedValue(opening);
    const source={version:1,tenantId:'tenant',registryId:'camera',siteId:'site',sourceEventId:'source',acceptedEventId:'accepted-event',envelopeDigest:'b'.repeat(64)};
    await observations.create({id:'obs',tenantId:'tenant',siteId:'site',cameraId:'camera',registryId:'camera',observedAt:new Date(),observationType:'tracking_count',i5AcceptedSource:source});
    const proof={version:1,tenantId:'tenant',registryId:'camera',siteId:'site',ledgerEventId:'v2-event',materializationIdempotencyKey:'seed-v2-event',sourceEventId:'source',acceptedEventId:'accepted-event',observationIds:['obs'],ledgerRuleId:'rule',envelopeDigest:'b'.repeat(64)};
    await events.updateOne({id:'v2-event'},{$set:{registryId:'camera',sourceEventIds:['source'],observationIds:['obs'],i5Materialization:{...proof,digest:ruleEpisodeHash(proof)}}});
    const body={decisionId:'v2-decision',opening:{incidentId:'incident',siteId:'site',registryId:'camera',ruleId:'alerts-rule',episodeId:'episode',openingAlertId:'alert',sourceEventId:'source'},workflowId:'north',revision:'r1',ownerId:'staff'};
    const digest=ruleEpisodeHash({version:2,tenantId:'tenant',body});
    expect(await domain.readStaffAssignment('tenant',{decisionId:'v2-decision',assignmentVersion:2,digest})).toMatchObject({status:'absent'});
    for(const field of ['incidentId','siteId','registryId','ruleId','episodeId','openingAlertId','sourceEventId'] as const){
      await expect(domain.assignStaffTaskV2('tenant',{...body,opening:{...body.opening,[field]:'foreign'}})).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    }
    await events.updateOne({id:'v2-event'},{$set:{'i5Materialization.digest':'c'.repeat(64)}});
    await expect(domain.assignStaffTaskV2('tenant',body)).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    await events.updateOne({id:'v2-event'},{$set:{'i5Materialization.digest':ruleEpisodeHash(proof)}});
    await observations.updateOne({id:'obs'},{$set:{'i5AcceptedSource.sourceEventId':'foreign'}});
    await expect(domain.assignStaffTaskV2('tenant',body)).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    await observations.updateOne({id:'obs'},{$set:{'i5AcceptedSource.sourceEventId':'source'}});
    await seed('ambiguous-v2');await events.updateOne({id:'ambiguous-v2'},{$set:{registryId:'camera',sourceEventIds:['source']}});
    await expect(domain.assignStaffTaskV2('tenant',body)).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    await events.deleteOne({id:'ambiguous-v2'});
    expect((await events.findOne({id:'v2-event'}).lean())?.task).toBeUndefined();
    expect(await audits.countDocuments({entityId:'v2-event'})).toBe(0);expect(await outbox.countDocuments({eventId:'v2-event'})).toBe(0);
    const assigned=await domain.assignStaffTaskV2('tenant',body);
    expect(assigned).toMatchObject({eventId:'v2-event',state:'assigned'});
    const event=await events.findOne({id:'v2-event'}).lean();expect(event?.i5IncidentBinding).toMatchObject({incidentId:'incident',ledgerEventId:'v2-event',ruleId:'alerts-rule',openingHash:'a'.repeat(64)});
    expect(await domain.readStaffAssignment('tenant',{decisionId:'v2-decision',assignmentVersion:2,digest:'c'.repeat(64)})).toMatchObject({status:'conflict'});
    await events.updateOne({id:'v2-event'},{$set:{'task.state':'accepted'},$inc:{version:1}});
    expect(await domain.readStaffAssignment('tenant',{decisionId:'v2-decision',assignmentVersion:2,digest})).toMatchObject({status:'committed',outcome:assigned});
    expect(await audits.countDocuments({entityId:'v2-event',action:'task.assign'})).toBe(1);expect(await outbox.countDocuments({eventId:'v2-event'})).toBe(1);
  });

  it('preserves the generic source marker on genuine owner-scheduled acceptance and attendance overdue rows',async()=>{
    // The Alerts opening RPC is a fixture double; task and scheduler writes use real Mongo.
    await domain.writeTaskPolicy({tenantId:'tenant',actorId:'admin',actorRole:'supervisor',commandId:'generic-deadline-policy',expectedRevision:null,
      workflowId:'north',name:'North',cameraIds:['camera'],allowedCameraIds:['camera'],policy:{...policy,revision:'r1',acceptanceDueMs:1000}});
    const opening={sourceKind:'generic_alert' as const,incidentId:'incident',siteId:'site',registryId:'camera',openingAlertId:'source',sourceEventId:'source',sourceActionableId:'source-action',
      sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
    const retained={version:1 as const,tenantId:'tenant',workspaceGeneration:1,opening,
      display:{typeKey:'custom-a',typeLabel:'Custom A',category:'operational',severity:'medium',occurredAtMs:1000,receivedAtMs:2000,timeAssurance:'unverified'},
      evidence:{available:true as const,refs:{snapshotObjectId:'tenants/tenant/alerts/source/snapshot.jpg'}}} as const;
    jest.mocked(readAlertsGenericIncidentTaskOpening).mockResolvedValue(retained);
    const request={decisionId:'generic-decision',opening,workflowId:'north',revision:'r1',ownerId:'staff'};
    const assigned=StaffTaskAssignResultSchema.parse(await domain.assignStaffTaskV2('tenant',request));
    expect((await events.findOne({tenantId:'tenant',id:assigned.eventId}).lean())?.evidenceRefs).toEqual(retained.evidence.refs);
    jest.mocked(readAlertsGenericIncidentTaskOpening).mockResolvedValue({...retained,evidence:{available:true,refs:{snapshotObjectId:'tenants/tenant/alerts/source/changed.jpg'}}});
    expect(await domain.assignStaffTaskV2('tenant',request)).toEqual(assigned);
    await expect(domain.assignStaffTaskV2('tenant',{...request,decisionId:'conflicting-evidence'})).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    expect((await events.findOne({tenantId:'tenant',id:assigned.eventId}).lean())?.evidenceRefs).toEqual(retained.evidence.refs);
    await events.updateOne({tenantId:'tenant',id:assigned.eventId},{$set:{'task.acceptanceDueAt':new Date(0),'task.nextAcceptanceCheckAt':new Date(0),'task.dueAt':new Date(0)}});
    expect(await domain.runAcceptanceDueTasks({tenantId:'tenant',limit:10})).toMatchObject({emitted:1});
    const acceptance=await outbox.findOne({tenantId:'tenant',eventId:assigned.eventId,eventType:'operations.ledger.task.acceptance-overdue.v1'}).lean().exec();
    expect(acceptance?.envelope).toMatchObject({sourceKind:'generic_alert',taskCycleId:assigned.taskCycleId,taskPolicyRevision:'r1'});
    expect(await domain.readCurrentStaffTask('tenant',{eventId:assigned.eventId,taskCycleId:assigned.taskCycleId,registryId:'camera'})).toMatchObject({available:true,acceptanceDueAt:0,acceptanceOverdueAt:expect.any(Number)});
    expect(await domain.runDueTasks({tenantId:'tenant',limit:10})).toMatchObject({emitted:1});
    const attendance=await outbox.findOne({tenantId:'tenant',eventId:assigned.eventId,eventType:'operations.ledger.action.overdue.v1'}).lean().exec();
    expect(attendance?.envelope).toMatchObject({sourceKind:'generic_alert',taskCycleId:assigned.taskCycleId,taskPolicyRevision:'r1'});
    expect(await domain.readCurrentStaffTask('tenant',{eventId:assigned.eventId,taskCycleId:assigned.taskCycleId,registryId:'camera'})).toMatchObject({available:true,dueAt:0,overdueAt:expect.any(Number)});
    await events.updateOne({tenantId:'tenant',id:assigned.eventId},{$set:{'task.dueAt':{malformed:true}}});
    expect(await domain.readCurrentStaffTask('tenant',{eventId:assigned.eventId,taskCycleId:assigned.taskCycleId,registryId:'camera'})).toEqual({available:false});
  });

  it('rechecks the exact assignee against the current canonical camera and policy before a human assignment', async () => {
    await seed('assignment-valid'); await events.updateOne({ id: 'assignment-valid' }, { $set: { registryId: 'canonical-camera', cameraId: 'display-camera' } });
    const command = { tenantId: 'tenant', eventId: 'assignment-valid', commandId: 'assign-valid', expectedVersion: 1, action: 'assign' as const,
      actorId: 'supervisor', actorRole: 'supervisor', assigneeId: 'worker', allowedCameraIds: ['canonical-camera'] };
    await domain.taskAction(command);
    expect((domain as any).staffAssigneesEligible).toHaveBeenCalledWith('tenant', ['worker'], 'canonical-camera', expect.objectContaining({ revision: 'current' }));
    expect((await events.findOne({ id: command.eventId }).lean())?.task?.assigneeId).toBe('worker');
    const eligibility = (domain as any).staffAssigneesEligible as jest.Mock; eligibility.mockClear(); eligibility.mockResolvedValue(false);
    const replay = await domain.taskAction(command) as { version: number; task?: { assigneeId?: string } };
    expect(replay).toMatchObject({ version: 2, task: { assigneeId: 'worker' } }); expect(eligibility).not.toHaveBeenCalled();
    expect(await audits.countDocuments({ commandId: command.commandId })).toBe(1); expect(await outbox.countDocuments({ eventId: command.eventId })).toBe(1);
    await expect(domain.taskAction({ ...command, assigneeId: 'different-worker' })).rejects.toThrow('LEDGER_COMMAND_CONFLICT');
    expect(await domain.taskAction({ ...command, allowedCameraIds: ['wrong-camera'] })).toBeNull();
    await expect(domain.taskAction({ ...command, actorRole: 'revoked-role' })).rejects.toThrow();
    await seed('assignment-denied');
    await expect(domain.taskAction({ ...command, eventId: 'assignment-denied', commandId: 'assign-denied', allowedCameraIds: ['camera'] })).rejects.toThrow('LEDGER_TASK_ASSIGNEE_UNAVAILABLE');
    expect((await events.findOne({ id: 'assignment-denied' }).lean())?.version).toBe(1);
    expect(await audits.countDocuments({ commandId: 'assign-denied' })).toBe(0); expect(await outbox.countDocuments({ eventId: 'assignment-denied' })).toBe(0);
  });

  it('records an acceptance deadline and reminders once per cycle without inventing an acceptance', async () => {
    const configured = { ...policy, revision: 'r1', acceptanceDueMs: 1000, reminderMs: 1000 };
    await domain.writeTaskPolicy({ tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', commandId: 'acceptance-policy', expectedRevision: null, workflowId: 'north', name: 'North', cameraIds: ['camera'], allowedCameraIds: ['camera'], policy: configured });
    await seed('acceptance-event'); await events.updateOne({ tenantId: 'tenant', id: 'acceptance-event' }, { $set: { registryId: 'camera', sourceEventIds: ['source'] } });
    const command = { decisionId: 'acceptance-decision', registryId: 'camera', sourceEventId: 'source', workflowId: 'north', revision: 'r1', ownerId: 'primary', backupId: 'backup' };
    const assigned = await domain.assignStaffTask('tenant', command) as { taskCycleId: string };
    expect((await events.findOne({ tenantId: 'tenant', id: 'acceptance-event' }).lean())?.task).toMatchObject({ state: 'assigned', assigneeId: 'primary', backupId: 'backup', acceptanceReminderMs: 1000 });
    await expect(domain.taskAction({ tenantId: 'tenant', eventId: 'acceptance-event', commandId: 'early-backup', expectedVersion: 2, action: 'accept', actorId: 'backup', actorRole: 'supervisor', allowedCameraIds: ['camera'] })).rejects.toThrow('LEDGER_TASK_ASSIGNEE_REQUIRED');
    await events.updateOne({ tenantId: 'tenant', id: 'acceptance-event' }, { $set: { 'task.acceptanceDueAt': new Date(0), 'task.nextAcceptanceCheckAt': new Date(0) } });
    expect(await domain.runAcceptanceDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ emitted: 1 });
    expect((await events.findOne({ tenantId: 'tenant', id: 'acceptance-event' }).lean())?.task).toMatchObject({ state: 'assigned', assigneeId: 'primary', cycleId: assigned.taskCycleId });
    expect(await outbox.countDocuments({ eventType: 'operations.ledger.task.acceptance-overdue.v1', eventId: 'acceptance-event' })).toBe(1);
    await events.updateOne({ tenantId: 'tenant', id: 'acceptance-event' }, { $set: { 'task.nextAcceptanceCheckAt': new Date(0) } });
    expect(await domain.runAcceptanceDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ emitted: 1 });
    expect(await outbox.countDocuments({ eventType: 'operations.ledger.task.acceptance-reminder.v1', eventId: 'acceptance-event' })).toBe(1);
    await domain.taskAction({ tenantId: 'tenant', eventId: 'acceptance-event', commandId: 'backup-accept', expectedVersion: 4, action: 'accept', actorId: 'backup', actorRole: 'supervisor', allowedCameraIds: ['camera'] });
    const accepted = await events.findOne({ tenantId: 'tenant', id: 'acceptance-event' }).lean();
    expect(accepted?.task).toMatchObject({ state: 'accepted', assigneeId: 'backup', primaryAssigneeId: 'primary' });
    expect(accepted?.task).not.toHaveProperty('nextAcceptanceCheckAt');
    expect(await domain.runAcceptanceDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ emitted: 0 });
    await domain.taskAction({ tenantId: 'tenant', eventId: 'acceptance-event', commandId: 'new-assignment', expectedVersion: 5, action: 'assign', actorId: 'supervisor', actorRole: 'supervisor', assigneeId: 'new-primary', allowedCameraIds: ['camera'] });
    const reassigned = await events.findOne({ tenantId: 'tenant', id: 'acceptance-event' }).lean();
    expect(reassigned?.task).toMatchObject({ state: 'assigned', assigneeId: 'new-primary', cycleId: 'new-assignment' });
    expect(reassigned?.task).not.toHaveProperty('primaryAssigneeId'); expect(reassigned?.task).not.toHaveProperty('backupId');
    expect(reassigned?.task).not.toHaveProperty('overdueAt');expect(reassigned?.task).not.toHaveProperty('acceptanceOverdueAt');
    await seed('accepted-on-time'); await events.updateOne({ tenantId: 'tenant', id: 'accepted-on-time' }, { $set: { registryId: 'camera', sourceEventIds: ['other-source'] } });
    await domain.assignStaffTask('tenant', { ...command, decisionId: 'on-time', sourceEventId: 'other-source' });
    await domain.taskAction({ tenantId: 'tenant', eventId: 'accepted-on-time', commandId: 'primary-accept', expectedVersion: 2, action: 'accept', actorId: 'primary', actorRole: 'supervisor', allowedCameraIds: ['camera'] });
    expect((await events.findOne({ tenantId: 'tenant', id: 'accepted-on-time' }).lean())?.task).not.toHaveProperty('nextAcceptanceCheckAt');
    expect(await outbox.countDocuments({ eventType: 'operations.ledger.task.acceptance-overdue.v1', eventId: 'accepted-on-time' })).toBe(0);
    await seed('stale-acceptance'); await events.updateOne({ tenantId: 'tenant', id: 'stale-acceptance' }, { $set: { registryId: 'camera', sourceEventIds: ['stale-source'] } });
    await domain.assignStaffTask('tenant', { ...command, decisionId: 'stale-decision', sourceEventId: 'stale-source' });
    await events.updateOne({ tenantId: 'tenant', id: 'stale-acceptance' }, { $set: { 'task.acceptanceDueAt': new Date(0), 'task.nextAcceptanceCheckAt': new Date(0) } });
    await workflows.updateOne({ tenantId: 'tenant', workflowId: 'north' }, { $set: { 'policy.revision': 'r2' } });
    expect(await domain.runAcceptanceDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ emitted: 0, reconciliationPending: true });
    expect(await outbox.countDocuments({ eventType: 'operations.ledger.task.acceptance-overdue.v1', eventId: 'stale-acceptance' })).toBe(0);
  });

  it('assigns a uniquely correlated staff task once and preserves human transitions', async () => {
    await domain.writeTaskPolicy({ tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', commandId: 'create-workflow', expectedRevision: null, workflowId: 'north', name: 'North', cameraIds: ['camera'], allowedCameraIds: ['camera'], policy: { ...policy, revision: 'r1' } });
    await seed('linked'); await events.updateOne({ tenantId: 'tenant', id: 'linked' }, { $set: { cameraId: 'display-camera', registryId: 'camera', sourceEventIds: ['source'] } });
    const command = { decisionId: 'decision', registryId: 'camera', sourceEventId: 'source', workflowId: 'north', revision: 'r1', ownerId: 'staff' };
    (domain as any).staffAssigneesEligible.mockResolvedValueOnce(false);
    await expect(domain.assignStaffTask('tenant', { ...command, decisionId: 'revoked' })).rejects.toThrow('LEDGER_TASK_ASSIGNEE_UNAVAILABLE');
    expect(await outbox.countDocuments({ eventId: 'linked' })).toBe(0);
    const assigned = await domain.assignStaffTask('tenant', command) as { eventId: string; taskCycleId: string; version: number };
    expect(assigned).toMatchObject({ eventId: 'linked', version: 2 });
    const eligibilityCalls = (domain as any).staffAssigneesEligible.mock.calls.length;
    (domain as any).staffAssigneesEligible.mockResolvedValueOnce(false);
    expect(await domain.assignStaffTask('tenant', command)).toEqual(assigned);
    expect((domain as any).staffAssigneesEligible).toHaveBeenCalledTimes(eligibilityCalls);
    (domain as any).staffAssigneesEligible.mockReset().mockResolvedValue(true);
    expect(await domain.assignStaffTask('tenant', { ...command, decisionId: 'linked-existing' })).toEqual(assigned);
    expect(await outbox.countDocuments({ eventId: 'linked', eventType: 'operations.ledger.task.transition.v1' })).toBe(1);
    expect((await outbox.findOne({ eventId: 'linked', eventType: 'operations.ledger.task.transition.v1' }).lean())?.envelope).toMatchObject({ cameraId: 'display-camera', registryId: 'camera', action: 'assign' });
    expect(await domain.taskCapabilities({ tenantId: 'tenant', eventId: 'linked', actorId: 'staff', actorRole: 'supervisor', allowedCameraIds: ['display-camera'] })).toBeNull();
    expect(await domain.taskAction({ tenantId: 'tenant', eventId: 'linked', commandId: 'wrong-scope', expectedVersion: 2, action: 'accept', actorId: 'staff', actorRole: 'supervisor', allowedCameraIds: ['display-camera'] })).toBeNull();
    expect(await domain.getException({ tenantId: 'tenant', exceptionId: 'linked', allowedCameraIds: ['camera'] })).toMatchObject({ cameraId: 'display-camera', registryId: 'camera' });
    await expect(domain.assignStaffTask('tenant', { ...command, ownerId: 'other' })).rejects.toThrow('LEDGER_COMMAND_CONFLICT');
    await expect(domain.assignStaffTask('tenant', { ...command, decisionId: 'different-owner', ownerId: 'other' })).rejects.toThrow('LEDGER_TASK_ALREADY_EXISTS');
    for (const [index, action] of (['accept', 'attend', 'resolve', 'verify'] as const).entries()) {
      await domain.taskAction({ tenantId: 'tenant', eventId: 'linked', commandId: `human-${action}`, expectedVersion: 2 + index, action,
        actorId: action === 'verify' ? 'verifier' : 'staff', actorRole: 'supervisor', allowedCameraIds: ['camera'],
        ...(['resolve', 'verify'].includes(action) ? { evidenceRefs: { recordingId: 'recording' } } : {}) });
    }
    expect((await events.findOne({ tenantId: 'tenant', id: 'linked' }).lean())?.task?.state).toBe('verified');
    expect((await outbox.findOne({ eventId: 'linked', 'envelope.action': 'verify' }).lean())?.envelope).toMatchObject({ cameraId: 'display-camera', registryId: 'camera', action: 'verify' });
    await domain.taskAction({ tenantId: 'tenant', eventId: 'linked', commandId: 'human-reopen', expectedVersion: 6, action: 'reopen', actorId: 'staff', actorRole: 'supervisor', allowedCameraIds: ['camera'] });
    expect((await events.findOne({ tenantId: 'tenant', id: 'linked' }).lean())?.task).toMatchObject({ state: 'assigned', cycleId: 'human-reopen' });
    await expect(domain.assignStaffTask('tenant', { ...command, decisionId: 'stale-revision', revision: 'stale' })).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await seed('ambiguous'); await events.updateOne({ tenantId: 'tenant', id: 'ambiguous' }, { $set: { registryId: 'camera', sourceEventIds: ['source'] } });
    await expect(domain.assignStaffTask('tenant', { ...command, decisionId: 'another' })).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    await expect(domain.assignStaffTask('tenant', { ...command, decisionId: 'foreign-camera', registryId: 'other' })).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    await expect(domain.assignStaffTask('foreign', { ...command, decisionId: 'foreign' })).rejects.toThrow();
  });

  it('freezes a named workflow per new task and preserves the legacy default', async () => {
    const north = { ...policy, revision: 'north-v1', attendanceDueMs: 2000, escalationRoleId: 'north-role', transitionRoles: Object.fromEntries(actions.map(action => [action, ['north-role']])) };
    const south = { ...policy, revision: 'south-v1', attendanceDueMs: 8000, escalationRoleId: 'south-role', transitionRoles: Object.fromEntries(actions.map(action => [action, ['south-role']])) };
    const write = { tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', expectedRevision: null, allowedCameraIds: ['camera', 'camera-two'], cameraIds: ['camera'] };
    const a = { ...write, workflowId: 'north', name: 'North', cameraIds: ['camera', 'camera-two'], commandId: 'north-command', policy: north };
    await domain.writeTaskPolicy(a); expect(await domain.writeTaskPolicy(a)).toMatchObject({ policy: north });
    await domain.writeTaskPolicy({ ...write, workflowId: 'south', name: 'South', commandId: 'south-command', policy: south });
    const reference = { workflowId: 'north', revision: 'north-v1', registryIds: ['camera'] };
    expect(await domain.readStaffWorkflow('tenant', reference)).toMatchObject({ revision: 'north-v1', attendanceDueMs: 2000, transitionRoles: { accept: ['north-role'] } });
    await expect(domain.readStaffWorkflow('tenant', { ...reference, revision: 'stale' })).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await expect(domain.readStaffWorkflow('tenant', { ...reference, registryIds: ['foreign-camera'] })).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await expect(domain.readStaffWorkflow('foreign', reference)).rejects.toThrow();
    expect((await domain.readTaskPolicy('tenant')).policy?.revision).toBe('current');
    const choices = await domain.listTaskPolicies({ tenantId: 'tenant', actorId: 'admin', allowedCameraIds: ['camera', 'camera-two'], internalToken: 'fixture-token', limit: 10 });
    expect(choices).toMatchObject({ defaultAvailable: true, nextCursor: null, items: [{ workflowId: 'north', name: 'North' }, { workflowId: 'south', name: 'South' }] });
    const narrowed = await domain.listTaskPolicies({ tenantId: 'tenant', actorId: 'admin', allowedCameraIds: ['camera'], internalToken: 'fixture-token', limit: 10 });
    expect(narrowed.items.map(item => item.workflowId)).toEqual(['south']);
    expect(JSON.stringify(narrowed)).not.toContain('North');
    await expect(domain.readTaskPolicy('tenant', 'north', ['other-camera'])).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    expect(await domain.readTaskPolicy('tenant', 'north', ['camera'], undefined, true)).toEqual({ policy: north });
    await expect(domain.readTaskPolicy('tenant', 'north', ['other-camera'], undefined, true)).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await settings.create({ tenantId: 'foreign', enabled: true, enabledSiteIds: [], rulePacks: [], updatedBy: 'fixture', taskPolicy: policy });
    await expect(domain.readTaskPolicy('foreign', 'north', ['camera'])).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await seed('north-event'); await seed('south-event'); await seed('default-event');
    expect(await domain.taskAction({ tenantId: 'tenant', eventId: 'north-event', actorId: 'worker', actorRole: 'north-role', allowedCameraIds: ['other-camera'], action: 'assign', workflowId: 'north', assigneeId: 'worker', expectedVersion: 1, commandId: 'wrong-camera' })).toBeNull();
    expect(await domain.taskAction({ tenantId: 'foreign', eventId: 'north-event', actorId: 'worker', actorRole: 'north-role', allowedCameraIds: ['camera'], action: 'assign', workflowId: 'north', assigneeId: 'worker', expectedVersion: 1, commandId: 'wrong-tenant' })).toBeNull();
    const base = { tenantId: 'tenant', actorId: 'worker', allowedCameraIds: ['camera'], action: 'assign' as const, assigneeId: 'worker', expectedVersion: 1 };
    const n = await domain.taskAction({ ...base, eventId: 'north-event', commandId: 'assign-north', actorRole: 'north-role', workflowId: 'north', expectedPolicyRevision: 'north-v1' });
    expect(await domain.taskAction({ ...base, eventId: 'north-event', commandId: 'assign-north', actorRole: 'north-role', workflowId: 'north', expectedPolicyRevision: 'north-v1' })).toMatchObject({ version: 2 });
    await seed('stale-event');
    await expect(domain.taskAction({ ...base, eventId: 'stale-event', commandId: 'stale-policy', actorRole: 'north-role', workflowId: 'north', expectedPolicyRevision: 'stale' })).rejects.toThrow('LEDGER_TASK_POLICY_VERSION_CONFLICT');
    const q = await domain.taskAction({ ...base, eventId: 'south-event', commandId: 'assign-south', actorRole: 'south-role', workflowId: 'south' });
    const d = await domain.taskAction({ ...base, eventId: 'default-event', commandId: 'assign-default', actorRole: 'supervisor' });
    expect(n?.task).toMatchObject({ workflowId: 'north', policyRevision: 'north-v1' }); expect(q?.task).toMatchObject({ workflowId: 'south', policyRevision: 'south-v1' }); expect(d?.task).not.toHaveProperty('workflowId');
    expect((await events.findOne({tenantId:'tenant',id:'north-event'}).lean().exec())?.task).not.toHaveProperty('overdueAt');
    expect((await events.findOne({tenantId:'tenant',id:'south-event'}).lean().exec())?.task).not.toHaveProperty('overdueAt');
    const dueAt=(task:unknown)=>{if(!task||typeof task!=='object')throw new Error('Task unavailable');const value=Reflect.get(task,'dueAt');if(!(value instanceof Date))throw new Error('Task deadline unavailable');return value.getTime();};
    const updatedAt=(value:unknown)=>{if(value instanceof Date)return value.getTime();if(typeof value==='string'||typeof value==='number')return new Date(value).getTime();throw new Error('Task update time unavailable');};
    expect(dueAt(n!.task) - updatedAt(n!.lastUpdatedAt)).toBe(2000);
    expect(dueAt(q!.task) - updatedAt(q!.lastUpdatedAt)).toBe(8000);
    expect(await domain.taskCapabilities({ tenantId: 'tenant', eventId: 'north-event', actorId: 'worker', actorRole: 'north-role', allowedCameraIds: ['camera'] })).toMatchObject({ available: true, policyRevision: 'north-v1' });
    expect(await domain.readTaskPolicy('tenant', 'north', ['camera'], 'north-event')).toEqual({ policy: north });
    await expect(domain.readTaskPolicy('tenant', 'north', ['other-camera'], 'north-event')).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await expect(domain.taskAction({ ...base, eventId: 'north-event', commandId: 'switch', actorRole: 'north-role', expectedVersion: 2, workflowId: 'south' })).rejects.toThrow('LEDGER_TASK_WORKFLOW_CONFLICT');
    await expect(domain.writeTaskPolicy({ ...a, commandId: 'north-change', expectedRevision: 'north-v1', policy: { ...north, revision: 'north-v2' } })).rejects.toThrow('LEDGER_TASK_POLICY_OPEN_CYCLES');
    const scope={ tenantId: 'tenant', id: { $in: ['north-event', 'south-event'] } };
    const shape=(rows:unknown[])=>rows.map(row=>{
      const task=row&&typeof row==='object'?Reflect.get(row,'task'):null;
      if(!task||typeof task!=='object')return {taskPresent:false};
      const due=Reflect.get(task,'dueAt'),overdue=Reflect.get(task,'overdueAt'),state=Reflect.get(task,'state');
      return {taskPresent:true,assigned:state==='assigned',accepted:state==='accepted',dueDate:due instanceof Date,
        due:due instanceof Date&&Number.isFinite(due.getTime())&&due.getTime()<=new Date().getTime(),
        overdueOwn:Object.prototype.hasOwnProperty.call(task,'overdueAt'),overdueNull:overdue===null,overdueType:typeof overdue};
    });
    const before=shape(await events.find(scope).sort({id:1}).lean().exec());
    const updated=await events.updateMany(scope, { $set: { 'task.dueAt': new Date(0) } });
    const after=shape(await events.find(scope).sort({id:1}).lean().exec());
    const sweepSettings=await settings.findOne({tenantId:'tenant'}).lean().exec();
    const cursorPresent=!!sweepSettings&&Object.prototype.hasOwnProperty.call(sweepSettings,'taskDueCursor');
    const cursorCount=await settings.countDocuments({tenantId:'tenant',taskDueCursor:{$exists:true}});
    const sweep=await domain.runDueTasks({ tenantId: 'tenant', limit: 10 });
    if(sweep.scanned!==2||sweep.emitted!==2)console.error(JSON.stringify({diagnostic:'ledger_due_fixture',before,after,
      matched:updated.matchedCount,modified:updated.modifiedCount,cursorPresent,cursorCount}));
    expect(sweep).toMatchObject({ scanned: 2, emitted: 2 });
    expect((await escalations.find({ tenantId: 'tenant' }).sort({ target: 1 }).lean().exec()).map(item => item.target)).toEqual(['north-role', 'south-role']);
    expect(await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'north-role', workflowId: 'north', allowedCameraIds: ['camera'] })).toMatchObject({ items: [{ event: { id: 'north-event' } }], hasMore: false });
    expect(await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'north-role', workflowId: 'south', allowedCameraIds: ['camera'] })).toMatchObject({ items: [] });
    expect(await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'north-role', workflowId: 'north', allowedCameraIds: ['other-camera'] })).toMatchObject({ items: [] });
    await seed('stale-named', { state: 'assigned', workflowId: 'north', policyRevision: 'superseded', cycleId: 'stale-cycle', dueAt: new Date(0) });
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 1, emitted: 0, reconciliationPending: true });
    expect(await escalations.countDocuments({ eventId: 'stale-named' })).toBe(0);
  });

  it('continues past ten unavailable tasks across restart and revisits rows behind the cursor', async () => {
    const common = { tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', expectedRevision: null, allowedCameraIds: ['camera'], cameraIds: ['camera'] };
    for (const name of ['blocked', 'ready']) await domain.writeTaskPolicy({ ...common, workflowId: name, name, commandId: `create-${name}`, policy: { ...policy, revision: `${name}-v1`, escalationRoleId: `${name}-role` } });
    for (let i = 0; i < 10; i += 1) await seed(`blocked-${i}`, { state: 'assigned', workflowId: 'blocked', policyRevision: 'blocked-v1', cycleId: `cycle-${i}`, dueAt: new Date(1000) });
    await seed('ready-z', { state: 'assigned', workflowId: 'ready', policyRevision: 'ready-v1', cycleId: 'ready-cycle', dueAt: new Date(1000) });
    const roles = jest.fn().mockImplementation(async (_tenant, role) => role !== 'blocked-role');
    Object.assign(domain, { escalationRoleActive: roles });
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 10, emitted: 0, skipReason: 'escalation_role_unavailable' });
    await seed('behind-cursor', { state: 'assigned', workflowId: 'ready', policyRevision: 'ready-v1', cycleId: 'late-cycle', dueAt: new Date(1000) });
    const restarted = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(restarted, { eventModel: events, auditModel: audits, outboxModel: outbox, settingsModel: settings, escalationModel: escalations, workflows, escalationRoleActive: roles });
    expect(await restarted.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 1, emitted: 1 });
    expect(await escalations.countDocuments({ eventId: 'ready-z' })).toBe(1);
    roles.mockResolvedValue(true);
    expect(await restarted.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 10, emitted: 10 });
    expect(await escalations.countDocuments({ eventId: 'behind-cursor' })).toBe(1);
    expect(await restarted.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 1, emitted: 1 });
    expect(await outbox.countDocuments({ eventType: 'operations.ledger.action.overdue.v1' })).toBe(12);
  });
  it('fences concurrent scheduler replicas and does not advance retained settings after tenant purge', async () => {
    await domain.writeTaskPolicy({ tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', commandId: 'make-named', expectedRevision: null, workflowId: 'named', name: 'Named', cameraIds: ['camera'], allowedCameraIds: ['camera'], policy: { ...policy, revision: 'named-v1' } });
    await seed('due-once', { state: 'assigned', workflowId: 'named', policyRevision: 'named-v1', cycleId: 'cycle-once', dueAt: new Date(0) });
    const replica = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(replica, { eventModel: events, auditModel: audits, outboxModel: outbox, settingsModel: settings, escalationModel: escalations, workflows, escalationRoleActive: jest.fn().mockResolvedValue(true) });
    const settled = await Promise.allSettled([domain.runDueTasks({ tenantId: 'tenant', limit: 1 }), replica.runDueTasks({ tenantId: 'tenant', limit: 1 })]);
    expect(settled.some(result => result.status === 'fulfilled')).toBe(true);
    expect(await escalations.countDocuments({ eventId: 'due-once' })).toBe(1);
    expect(await outbox.countDocuments({ eventId: 'due-once', eventType: 'operations.ledger.action.overdue.v1' })).toBe(1);
    const before = await settings.findOne({ tenantId: 'tenant' }).lean();
    await connection.model(OperationsAlertTriageTenantFenceEntity.name).updateOne({ _id: 'tenant' }, { $set: { purgedAt: new Date() } });
    await expect(replica.runDueTasks({ tenantId: 'tenant', limit: 1 })).rejects.toThrow();
    const after = await settings.findOne({ tenantId: 'tenant' }).lean();
    expect(after?.taskDueCursorVersion).toEqual(before?.taskDueCursorVersion);
    expect(after?.taskDueCursor).toEqual(before?.taskDueCursor);
  });
  it('does not advance the cursor when purge occurs after an overdue effect commits', async () => {
    await domain.writeTaskPolicy({ tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', commandId: 'make-named', expectedRevision: null, workflowId: 'named', name: 'Named', cameraIds: ['camera'], allowedCameraIds: ['camera'], policy: { ...policy, revision: 'named-v1' } });
    await seed('purge-race', { state: 'assigned', workflowId: 'named', policyRevision: 'named-v1', cycleId: 'purge-cycle', dueAt: new Date(0) });
    const originalStart = connection.startSession.bind(connection);
    let started = 0;
    const spy = jest.spyOn(connection, 'startSession').mockImplementation(async () => {
      started += 1;
      if (started === 2) await connection.model(OperationsAlertTriageTenantFenceEntity.name).updateOne({ _id: 'tenant' }, { $set: { purgedAt: new Date() } });
      return originalStart();
    });
    try {
      await expect(domain.runDueTasks({ tenantId: 'tenant', limit: 1 })).rejects.toThrow('operations_ledger_tenant_purged');
      expect(await escalations.countDocuments({ eventId: 'purge-race' })).toBe(1);
      expect(await outbox.countDocuments({ eventId: 'purge-race', eventType: 'operations.ledger.action.overdue.v1' })).toBe(1);
      const retained = await settings.findOne({ tenantId: 'tenant' }).lean();
      expect(retained?.taskDueCursorVersion).toBeUndefined();
      expect(retained?.taskDueCursor).toBeUndefined();
    } finally { spy.mockRestore(); }
  });
  it('never escalates a named task through the legacy scheduler after a concurrent workflow appears', async () => {
    await domain.writeTaskPolicy({ tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', commandId: 'same-revision', expectedRevision: null, workflowId: 'named', name: 'Named', cameraIds: ['camera'], allowedCameraIds: ['camera'], policy: { ...policy, escalationRoleId: 'named-role' } });
    await seed('named-due', { state: 'assigned', workflowId: 'named', policyRevision: 'current', cycleId: 'named-cycle', dueAt: new Date(0) });
    const exists = jest.spyOn(workflows, 'exists').mockReturnValueOnce({ maxTimeMS: () => ({ exec: async () => null }) } as never);
    try {
      expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 0, emitted: 0 });
      expect(await escalations.countDocuments({ eventId: 'named-due' })).toBe(0);
    } finally { exists.mockRestore(); }
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 1, emitted: 1 });
    expect(await escalations.findOne({ eventId: 'named-due' }).lean()).toMatchObject({ target: 'named-role', workflowId: 'named' });
  });
  it('reopens a verified named cycle with its current policy while retaining workflow identity', async () => {
    const first = { ...policy, revision: 'named-v1', transitionRoles: Object.fromEntries(actions.map(action => [action, ['old-role']])) };
    const next = { ...policy, revision: 'named-v2', attendanceDueMs: 9000, transitionRoles: Object.fromEntries(actions.map(action => [action, ['new-role']])) };
    const base = { tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', workflowId: 'named', name: 'Named', cameraIds: ['camera'], allowedCameraIds: ['camera'] };
    await domain.writeTaskPolicy({ ...base, commandId: 'create-named', expectedRevision: null, policy: first });
    await seed('closed-named', { state: 'verified', workflowId: 'named', policyRevision: 'named-v1', assigneeId: 'worker', cycleId: 'old-cycle', overdueAt: new Date(1), acceptanceOverdueAt: new Date(1), retainedNull: null });
    await domain.writeTaskPolicy({ ...base, commandId: 'update-named', expectedRevision: 'named-v1', policy: next });
    await expect(domain.writeTaskPolicy({ ...base, commandId: 'reuse-old-revision', expectedRevision: 'named-v2', policy: first })).rejects.toThrow('LEDGER_TASK_POLICY_VERSION_CONFLICT');
    expect(await domain.taskCapabilities({ tenantId: 'tenant', eventId: 'closed-named', actorId: 'worker', actorRole: 'new-role', allowedCameraIds: ['camera'] })).toMatchObject({ available: true, policyRevision: 'named-v2', workflowId: 'named', actions: [{ action: 'reopen' }] });
    await expect(domain.taskAction({ tenantId: 'tenant', eventId: 'closed-named', commandId: 'old-role-reopen', expectedVersion: 1, action: 'reopen', actorId: 'worker', actorRole: 'old-role', allowedCameraIds: ['camera'] })).rejects.toThrow('LEDGER_TASK_ACTION_FORBIDDEN');
    const reopened = await domain.taskAction({ tenantId: 'tenant', eventId: 'closed-named', commandId: 'new-role-reopen', expectedVersion: 1, action: 'reopen', actorId: 'worker', actorRole: 'new-role', allowedCameraIds: ['camera'] });
    expect(reopened?.task).toMatchObject({ state: 'assigned', workflowId: 'named', policyRevision: 'named-v2', cycleId: 'new-role-reopen' });
    const persistedReopen=(await events.findOne({tenantId:'tenant',id:'closed-named'}).lean().exec())?.task;
    expect(persistedReopen).not.toHaveProperty('overdueAt');expect(persistedReopen).not.toHaveProperty('acceptanceOverdueAt');
    expect(persistedReopen).toMatchObject({retainedNull:null});
    const task:unknown=reopened?.task,updated:unknown=reopened?.lastUpdatedAt;
    if(!task||typeof task!=='object')throw new Error('Reopened task unavailable');
    const deadline:unknown=Reflect.get(task,'dueAt');
    if(!(deadline instanceof Date))throw new Error('Reopened task deadline unavailable');
    if(!(updated instanceof Date)&&typeof updated!=='string'&&typeof updated!=='number')throw new Error('Reopened task update time unavailable');
    const updatedMs=updated instanceof Date?updated.getTime():new Date(updated).getTime();
    expect(deadline.getTime()-updatedMs).toBe(9000);
  });
  it('sweeps absent and legacy-null attendance markers once while retaining completed markers', async () => {
    await seed('legacy-null-default', { state:'assigned', cycleId:'default-null', policyRevision:'current', dueAt:new Date(0), overdueAt:null });
    await seed('marked-default', { state:'assigned', cycleId:'default-marked', policyRevision:'current', dueAt:new Date(0), overdueAt:new Date(1) });
    expect(await domain.runDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:1,emitted:1});
    expect(await domain.runDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:0,emitted:0});
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'legacy-null-default',eventType:'operations.ledger.action.overdue.v1'})).toBe(1);
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'marked-default',eventType:'operations.ledger.action.overdue.v1'})).toBe(0);
    await domain.writeTaskPolicy({tenantId:'tenant',actorId:'admin',actorRole:'supervisor',commandId:'legacy-null-workflow',expectedRevision:null,workflowId:'named',name:'Named',cameraIds:['camera'],allowedCameraIds:['camera'],policy});
    await seed('legacy-null-named', { state:'assigned', workflowId:'named', cycleId:'named-null', policyRevision:'current', dueAt:new Date(0), overdueAt:null });
    await seed('marked-named', { state:'assigned', workflowId:'named', cycleId:'named-marked', policyRevision:'current', dueAt:new Date(0), overdueAt:new Date(1) });
    expect(await domain.runDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:1,emitted:1});
    expect(await domain.runDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:0,emitted:0});
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'legacy-null-named',eventType:'operations.ledger.action.overdue.v1'})).toBe(1);
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'marked-named',eventType:'operations.ledger.action.overdue.v1'})).toBe(0);
  });
  it('records a legacy-null acceptance deadline once without a reminder or human transition', async () => {
    await settings.updateOne({tenantId:'tenant'},{$set:{'taskPolicy.acceptanceDueMs':1000}});
    await seed('legacy-null-acceptance', {state:'assigned',cycleId:'accept-null',policyRevision:'current',assigneeId:'worker',acceptanceDueAt:new Date(0),nextAcceptanceCheckAt:new Date(0),acceptanceOverdueAt:null,acceptanceReminderMs:null});
    expect(await domain.runAcceptanceDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:1,emitted:1});
    expect(await domain.runAcceptanceDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:0,emitted:0});
    expect((await events.findOne({tenantId:'tenant',id:'legacy-null-acceptance'}).lean().exec())?.task).toMatchObject({state:'assigned',acceptanceOverdueAt:expect.any(Date)});
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'legacy-null-acceptance',eventType:'operations.ledger.task.acceptance-overdue.v1'})).toBe(1);
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'legacy-null-acceptance',eventType:'operations.ledger.task.acceptance-reminder.v1'})).toBe(0);
  });
  it('keeps legacy reviews available only on unmanaged events and fences new ownership atomically', async () => {
    await seed('managed'); await seed('unmanaged');
    const common = { tenantId: 'tenant', actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'], status: 'reviewing' as const };
    const result = await domain.reviewEvent({ ...common, eventId: 'managed', commandId: 'v2', expectedVersion: 1 });
    expect(result).toMatchObject({ i5Managed: true, version: 2 });
    expect(await domain.reviewEvent({ ...common, eventId: 'managed' })).toBeNull();
    expect(await domain.reviewEvent({ ...common, eventId: 'unmanaged' })).toMatchObject({ version: 2 });
    expect(await audits.countDocuments({ entityId: 'managed' })).toBe(1);
    expect(await audits.countDocuments({ entityId: 'unmanaged' })).toBe(1);
  });

  it('serializes a legacy review against a versioned ownership claim', async () => {
    await seed('race');
    const base = { tenantId: 'tenant', eventId: 'race', actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'] };
    const results = await Promise.allSettled([
      domain.reviewEvent({ ...base, status: 'reviewing' }),
      domain.reviewEvent({ ...base, status: 'resolved', commandId: 'claim', expectedVersion: 1 }),
    ]);
    const event = await events.findOne({ id: 'race' }).lean();
    expect(event?.version).toBe(2);
    expect(await audits.countDocuments({ entityId: 'race' })).toBe(1);
    if (event?.i5Managed) {
      expect(event.status).toBe('resolved');
      expect(results[0]).toMatchObject({ status: 'fulfilled', value: null });
    } else {
      expect(event?.status).toBe('reviewing');
      expect(results[1]).toMatchObject({ status: 'rejected' });
    }
  });

  it('blocks all event and audit writes after the existing tenant purge fence is set', async () => {
    await seed('purged');
    await connection.model(OperationsAlertTriageTenantFenceEntity.name).create({ _id: 'tenant', version: 1, purgedAt: new Date() });
    await expect(domain.reviewEvent({ tenantId: 'tenant', eventId: 'purged', actorId: 'supervisor', actorRole: 'supervisor',
      allowedCameraIds: ['camera'], status: 'reviewing', commandId: 'after-purge', expectedVersion: 1 })).rejects.toThrow('operations_ledger_tenant_purged');
    expect(await audits.countDocuments({})).toBe(0);
    expect(await events.findOne({ id: 'purged' }).lean()).toMatchObject({ version: 1, status: 'open' });
  });

  it('commits one of two concurrent decisions and replays only its identical command', async () => {
    await seed('decision');
    const base = { tenantId: 'tenant', eventId: 'decision', actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'], expectedVersion: 1 };
    const commands = [{ ...base, commandId: 'one', status: 'reviewing' as const }, { ...base, commandId: 'two', status: 'resolved' as const }];
    const results = await Promise.allSettled(commands.map(command => domain.reviewEvent(command)));
    const winners = results.map((result, index) => ({ result, index })).filter(item => item.result.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    const loser = results.find(result => result.status === 'rejected') as PromiseRejectedResult;
    expect(loser.reason).toMatchObject({ status: 409 });
    const winner = commands[winners[0].index];
    const saved = await events.findOne({ tenantId: 'tenant', id: 'decision' }).lean().exec();
    expect(saved).toMatchObject({ status: winner.status, version: 2 });
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(1);
    expect(await domain.reviewEvent(winner)).toMatchObject({ status: winner.status, version: 2 });
    await expect(domain.reviewEvent({ ...winner, status: winner.status === 'reviewing' ? 'resolved' : 'reviewing' })).rejects.toThrow('LEDGER_COMMAND_CONFLICT');
    expect(await domain.reviewEvent({ ...winner, allowedCameraIds: [] })).toBeNull();
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(1);
  }, 30000);

  it('aborts the event update if the audit write fails', async () => {
    await seed('rollback');
    await expect(domain.reviewEvent({ tenantId: 'tenant', eventId: 'rollback', status: 'resolved', actorId: 'fixture-audit-failure',
      actorRole: 'supervisor', allowedCameraIds: ['camera'], commandId: 'rollback-command', expectedVersion: 1 })).rejects.toThrow('fixture_audit_failure');
    expect(await events.findOne({ tenantId: 'tenant', id: 'rollback' }).lean().exec()).toMatchObject({ status: 'open', version: 1 });
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(0);
  });

  it('updates a versioned policy once and rejects replacement with open cycles', async () => {
    const next = { ...policy, revision: 'next', attendanceDueMs: 120000 };
    const command = { tenantId: 'tenant', actorId: 'supervisor', actorRole: 'supervisor', commandId: 'policy-command', expectedRevision: 'current', policy: next };
    expect(await domain.writeTaskPolicy(command)).toEqual({ policy: next });
    expect(await domain.writeTaskPolicy(command)).toEqual({ policy: next });
    expect(await audits.countDocuments({ tenantId: 'tenant', commandId: 'policy-command' })).toBe(1);
    await seed('open-task', { state: 'accepted', cycleId: 'cycle', policyRevision: 'next', assigneeId: 'supervisor', dueAt: new Date(0) });
    await expect(domain.writeTaskPolicy({ ...command, commandId: 'next-policy', expectedRevision: 'next', policy: { ...next, revision: 'later' } })).rejects.toThrow('LEDGER_TASK_POLICY_OPEN_CYCLES');
    expect((await settings.findOne({ tenantId: 'tenant' }).lean().exec())?.taskPolicy?.revision).toBe('next');
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(1);
  });

  it('lists only same-tenant role escalations whose event camera is explicitly visible', async () => {
    await seed('visible'); await seed('hidden');
    await events.updateOne({ tenantId: 'tenant', id: 'hidden' }, { $set: { cameraId: 'camera-other' } });
    await events.collection.insertOne({ id: 'foreign', tenantId: 'tenant-b', cameraId: 'camera', version: 1 } as any);
    for (const [tenantId, eventId] of [['tenant', 'visible'], ['tenant', 'hidden'], ['tenant-b', 'foreign']])
      await escalations.create({ id: `queue-${eventId}`, tenantId, siteId: 'site', eventId, channel: 'role', target: 'role-supervisor', status: 'pending', createdAt: new Date() });
    const result = await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'role-supervisor', allowedCameraIds: ['camera'] });
    expect(result.items.map(item => item.id)).toEqual(['queue-visible']);
    expect(await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'role-supervisor', allowedCameraIds: [] })).toEqual({ items: [], hasMore: false });
  });

  it('acknowledges a scoped role escalation once and replays the original receipt', async () => {
    await seed('queue-event', { state: 'accepted', cycleId: 'cycle', policyRevision: 'current', assigneeId: 'worker', dueAt: new Date(0) });
    await escalations.create({ id: 'queue-id', tenantId: 'tenant', siteId: 'site', eventId: 'queue-event', channel: 'role', target: 'role-supervisor', status: 'pending', reason: 'attendance_overdue', createdAt: new Date() });
    const input = { tenantId: 'tenant', eventId: 'queue-event', escalationId: 'queue-id', roleId: 'role-supervisor', actorId: 'supervisor', commandId: 'ack-one', expectedVersion: 1, allowedCameraIds: ['camera'] };
    expect(await domain.acknowledgeRoleEscalation({ ...input, allowedCameraIds: ['other'] })).toBeNull();
    const result = await domain.acknowledgeRoleEscalation(input);
    expect(result).toEqual({ id: 'queue-id', eventId: 'queue-event', status: 'acknowledged', version: 2 });
    expect(await domain.acknowledgeRoleEscalation(input)).toEqual(result);
    await expect(domain.acknowledgeRoleEscalation({ ...input, commandId: 'ack-two', expectedVersion: 2 })).rejects.toThrow('LEDGER_ROLE_ACK_CONFLICT');
    expect(await audits.countDocuments({ tenantId: 'tenant', action: 'role-escalation.ack' })).toBe(1);
  });

  it('processes current-policy work behind more than a batch of old-policy tasks', async () => {
    for (let i = 0; i < 3; i += 1) await seed(`old-${i}`, { state: 'assigned', cycleId: `old-${i}`, policyRevision: 'old', dueAt: new Date(0) });
    await seed('current', { state: 'accepted', cycleId: 'current-cycle', policyRevision: 'current', dueAt: new Date(1) });
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 2 })).toEqual({ scanned: 1, emitted: 1, reconciliationPending: true });
    expect(await events.countDocuments({ tenantId: 'tenant', id: /^old-/, version: 1, 'task.overdueAt': { $exists: false } })).toBe(3);
    expect(await events.findOne({ tenantId: 'tenant', id: 'current' }).lean().exec()).toMatchObject({ version: 2, task: { policyRevision: 'current' } });
    expect(await outbox.countDocuments({ tenantId: 'tenant', eventType: 'operations.ledger.action.overdue.v1', direction: 'outbound' })).toBe(1);
    expect(await escalations.find({ tenantId: 'tenant', eventId: 'current' }).lean().exec()).toEqual([expect.objectContaining({ channel: 'role', target: 'role-supervisor', status: 'pending', reason: 'attendance_overdue' })]);
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 2 })).toEqual({ scanned: 0, emitted: 0, reconciliationPending: true });
    expect(await outbox.countDocuments({ tenantId: 'tenant' })).toBe(1);
    expect(await escalations.countDocuments({ tenantId: 'tenant', eventId: 'current' })).toBe(1);
  });

  it('rolls back overdue state and outbox when the role escalation cannot be recorded', async () => {
    await settings.updateOne({ tenantId: 'tenant' }, { $set: { 'taskPolicy.escalationRoleId': 'fixture-failed-role' } });
    await seed('due-failure', { state: 'assigned', cycleId: 'cycle', policyRevision: 'current', dueAt: new Date(0) });
    await expect(domain.runDueTasks({ tenantId: 'tenant', limit: 2 })).rejects.toThrow('fixture_escalation_failure');
    expect(await events.findOne({ tenantId: 'tenant', id: 'due-failure' }).lean().exec()).toMatchObject({ version: 1, task: { state: 'assigned' } });
    expect(await outbox.countDocuments({ tenantId: 'tenant' })).toBe(0);
    expect(await escalations.countDocuments({ tenantId: 'tenant' })).toBe(0);
  });
});
