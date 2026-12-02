import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COMMAND_TOWER_READ_AUDIENCE_V3, COMMAND_TOWER_READ_MAX_TTL_SECONDS_V3, COMMAND_TOWER_READ_PURPOSE_V3,
  CommandTowerCoreReadRequestV3Schema, CommandTowerReadAuthorityRequestV3Schema, CommandTowerReadVerifiedClaimsV3Schema,
  bindVerifiedCommandTowerReadClaimsV3, commandTowerReadResourceDigestV3,
} from '../dist/ticket-command-tower-read-authority-v3.js';
import { TicketCommandTowerDetailV3Schema } from '../dist/incident-task-context-v3.js';

const query = { level: 'portfolio', state: 'all', from: 1000, to: 2000, limit: 50 };
const selection = { siteId: 'site-a', registryId: 'camera-a', incidentId: 'incident-a', eventId: 'event-a', cycleId: 'cycle-a' };
const wire = {
  version: 3, tenantId: 'tenant-a', assertion: 'fixture.header.signature',
  resource: { kind: 'drilldown', query },
};
const request = CommandTowerReadAuthorityRequestV3Schema.parse(wire);
const coreWire = {
  version: 3, tenantId: wire.tenantId, resource: wire.resource,
  browserAccessToken: 'browser.payload.signature', coreWorkloadToken: 'workload.payload.signature',
};

test('binds each projected reason to one escalated ticket history entry without requiring it on older reads', () => {
  const { cycleId, ...scope } = selection;
  const transition = { ...selection, tenantId: wire.tenantId, version: 3,
    eventType: 'operations.ledger.ticket.transition.v3', openingAlertId: 'opening-a', sourceEventId: 'source-a',
    eventVersion: 2, commandId: 'escalation-a', actorId: 'operations-ledger-service', occurredAt: 1000,
    action: 'escalate', state: 'assigned', severity: 'high', assigneeId: 'supervisor-a', assignedGroupId: 'team-a',
    staffGroupRevision: 3, policyRevision: 'policy-a', escalationLevel: 2 };
  const status = { ...scope, available: true, tenantId: wire.tenantId, actions: [], task: {
    cycleId, eventVersion: 2, state: 'assigned', severity: 'high', assigneeId: 'supervisor-a',
    assignedGroupId: 'team-a', staffGroupRevision: 3, workflowId: 'workflow-a', policyRevision: 'policy-a',
    verificationRequired: false,
  } };
  const legacy = { status, timeline: [transition] };
  const reason = { eventVersion: 2, commandId: transition.commandId, reason: 'no_eligible_members' };
  assert.deepEqual(TicketCommandTowerDetailV3Schema.parse(legacy), legacy);
  const current = { ...legacy, escalationReasons: [reason] };
  assert.deepEqual(TicketCommandTowerDetailV3Schema.parse(current), current);
  for (const changed of [
    { timeline: null }, { escalationReasons: [{ ...reason, commandId: 'different-command' }] },
    { escalationReasons: [{ ...reason, eventVersion: 1 }] }, { escalationReasons: [reason, reason] },
    { escalationReasons: [{ ...reason, reason: 'free-form notes' }] },
    { escalationReasons: [{ ...reason, supervisorPrincipalId: 'private-detail' }] },
  ]) assert.equal(TicketCommandTowerDetailV3Schema.safeParse({ ...current, ...changed }).success, false);
});

test('accepts Core read selectors with distinct bounded compact tokens', () => {
  assert.deepEqual(CommandTowerCoreReadRequestV3Schema.parse(coreWire), coreWire);
  const ticket = {
    ...coreWire, resource: { kind: 'ticket', selection }, coreWorkloadToken: `${'a'.repeat(8188)}.b.c`,
  };
  assert.deepEqual(CommandTowerCoreReadRequestV3Schema.parse(ticket), ticket);
});

test('rejects missing, malformed, overlong or duplicate Core read credentials and caller scope', () => {
  for (const changed of [
    { browserAccessToken: undefined }, { coreWorkloadToken: undefined },
    { browserAccessToken: 'Bearer browser.payload.signature' }, { coreWorkloadToken: 'workload.payload.' },
    { browserAccessToken: `${'a'.repeat(8189)}.b.c` }, { coreWorkloadToken: `${'a'.repeat(8189)}.b.c` },
    { coreWorkloadToken: coreWire.browserAccessToken }, { assertion: wire.assertion },
    { allowedSiteIds: ['site-a'] }, { resource: { kind: 'ticket', selection: { ...selection, cycleId: undefined } } },
  ]) {
    assert.equal(CommandTowerCoreReadRequestV3Schema.safeParse({ ...coreWire, ...changed }).success, false);
  }
});

const actor = {
  issuer: 'https://idp.example.test/keycloak/realms/tenant-a',
  tenantId: wire.tenantId, subject: 'subject-a', session: { kind: 'sid', id: 'session-a' }, nowSeconds: 1005,
};
// This fixture stands in for the projection received after successful public-key verification.
const verified = {
  iss: actor.issuer, aud: COMMAND_TOWER_READ_AUDIENCE_V3, purpose: COMMAND_TOWER_READ_PURPOSE_V3,
  principalType: 'user', sub: actor.subject, tenantId: actor.tenantId, session: actor.session,
  resourceDigest: commandTowerReadResourceDigestV3(request), iat: 1000, exp: 1010,
};

test('accepts only the Command Tower read selector shapes and preserves the opaque proof', () => {
  assert.deepEqual(request, wire);
  for (const resource of [
    { kind: 'drilldown', query: { ...query, level: 'site', siteId: 'site-a' } },
    { kind: 'drilldown', query: { ...query, level: 'site', siteId: 'site-a', includeFilterChoices: '1' } },
    { kind: 'drilldown', query: { ...query, level: 'tickets', siteId: 'site-a', cursor: 'opaque-cursor' } },
    { kind: 'drilldown', query: { ...query, level: 'tickets', siteId: 'site-a', areaId: 'area-a', staffGroupId: 'team-a' } },
    { kind: 'ticket', selection },
  ]) {
    assert.deepEqual(CommandTowerReadAuthorityRequestV3Schema.parse({ ...wire, resource }).resource, resource);
  }
  for (const resource of [
    { kind: 'drilldown', query: { ...query, from: '1000' } },
    { kind: 'drilldown', query: { ...query, state: undefined } },
    { kind: 'drilldown', query: { ...query, from: query.to } },
    { kind: 'drilldown', query: { ...query, level: 'area', siteId: 'site-a' } },
    { kind: 'drilldown', query: { ...query, level: 'tickets' } },
    { kind: 'drilldown', query: { ...query, level: 'site', siteId: 'site-a', areaId: 'area-a' } },
    { kind: 'drilldown', query: { ...query, level: 'site', siteId: 'site-a', staffGroupId: 'team-a' } },
    { kind: 'drilldown', query: { ...query, level: 'tickets', siteId: 'site-a', includeFilterChoices: '1' } },
    { kind: 'drilldown', query: { ...query, level: 'site', siteId: 'site-a', severity: 'high', includeFilterChoices: '1' } },
    { kind: 'drilldown', query: { ...query, cursor: 'unexpected-cursor' } },
    { kind: 'ticket', selection: { ...selection, cycleId: undefined } },
    { kind: 'action', selection: { ...selection, action: 'claim' } },
  ]) {
    assert.equal(CommandTowerReadAuthorityRequestV3Schema.safeParse({ ...wire, resource }).success, false);
  }
});

test('binds area and staff group filters to the signed owner read', () => {
  const filtered = CommandTowerReadAuthorityRequestV3Schema.parse({ ...wire, resource: {
    kind: 'drilldown', query: { ...query, level: 'tickets', siteId: 'site-a', areaId: 'area-a', staffGroupId: 'team-a' },
  } });
  const proof = { ...verified, resourceDigest: commandTowerReadResourceDigestV3(filtered) };
  assert.deepEqual(bindVerifiedCommandTowerReadClaimsV3(proof, filtered, actor), proof);
  for (const change of [{ areaId: 'area-b' }, { staffGroupId: undefined }]) {
    const changed = CommandTowerReadAuthorityRequestV3Schema.parse({ ...filtered, resource: {
      ...filtered.resource, query: { ...filtered.resource.query, ...change },
    } });
    assert.equal(bindVerifiedCommandTowerReadClaimsV3(proof, changed, actor), null);
  }
});

test('rejects no proof and caller-asserted actor or derived camera scope', () => {
  for (const changed of [
    { assertion: undefined }, { assertion: '' }, { assertion: 'fixture.payload.' },
    { assertion: 'Bearer fixture.header.signature' }, { assertion: 'a'.repeat(4097) },
    { actor }, { principalId: actor.subject }, { permissions: ['operations.ledger.read'] },
    { allowedSiteIds: ['site-a'] }, { allowedCameraIds: ['camera-a'] },
    { resource: { kind: 'ticket', selection: { ...selection, areaId: 'area-a' } } },
  ]) {
    assert.equal(CommandTowerReadAuthorityRequestV3Schema.safeParse({ ...wire, ...changed }).success, false);
  }
  assert.equal(bindVerifiedCommandTowerReadClaimsV3(undefined, request, actor), null);
  assert.equal(bindVerifiedCommandTowerReadClaimsV3({ ...verified, allowedCameraIds: ['camera-a'] }, request, actor), null);
});

test('binds only the exact verified human actor and browser session', () => {
  assert.deepEqual(bindVerifiedCommandTowerReadClaimsV3(verified, request, actor), verified);
  for (const changed of [
    { principalType: 'client' }, { principalType: undefined }, { sub: 'different-subject' }, { sub: '' },
    { session: undefined }, { session: { ...actor.session, id: 'different-session' } },
    { session: { ...actor.session, kind: 'jti' } },
  ]) {
    assert.equal(bindVerifiedCommandTowerReadClaimsV3({ ...verified, ...changed }, request, actor), null);
  }
  assert.equal(bindVerifiedCommandTowerReadClaimsV3(verified, request, { ...actor, subject: 'different-subject' }), null);
});

test('rejects expired future and overlong Command Tower read authority', () => {
  for (const changed of [
    { exp: actor.nowSeconds }, { iat: actor.nowSeconds + 1 },
    { exp: verified.iat + COMMAND_TOWER_READ_MAX_TTL_SECONDS_V3 + 1 },
    { iat: verified.exp }, { iat: '1000' }, { exp: undefined },
  ]) {
    assert.equal(bindVerifiedCommandTowerReadClaimsV3({ ...verified, ...changed }, request, actor), null);
  }
  assert.equal(bindVerifiedCommandTowerReadClaimsV3(verified, request, { ...actor, nowSeconds: Number.NaN }), null);
  assert.equal(bindVerifiedCommandTowerReadClaimsV3(verified, request, { ...actor, nowSeconds: 1009 })?.exp, 1010);
});

test('rejects wrong issuer audience purpose or tenant before deriving scope', () => {
  for (const changed of [
    { iss: 'https://other.example.test/keycloak/realms/tenant-a' }, { iss: 'invalid-url' },
    { iss: 'http://idp.example.test/keycloak/realms/tenant-a' },
    { aud: 'browser-client' }, { aud: [verified.aud, 'other-owner'] },
    { purpose: 'operations.ledger.tasks.action.v3' }, { tenantId: 'tenant-b' },
  ]) {
    assert.equal(bindVerifiedCommandTowerReadClaimsV3({ ...verified, ...changed }, request, actor), null);
  }
  assert.equal(bindVerifiedCommandTowerReadClaimsV3(verified, { ...request, tenantId: 'tenant-b' }, actor), null);
  assert.equal(bindVerifiedCommandTowerReadClaimsV3(verified, request, { ...actor, tenantId: 'tenant-b' }), null);
});

test('binds verified read authority to the entire requested resource', () => {
  const exact = tenantId => CommandTowerReadAuthorityRequestV3Schema.parse({
    ...wire, tenantId, resource: { kind: 'ticket', selection },
  });
  const ticket = exact(actor.tenantId);
  assert.notEqual(commandTowerReadResourceDigestV3(ticket), commandTowerReadResourceDigestV3(exact('tenant-b')));
  const proof = { ...verified, resourceDigest: commandTowerReadResourceDigestV3(ticket) };
  assert.equal(CommandTowerReadVerifiedClaimsV3Schema.safeParse(proof).success, true);
  assert.deepEqual(bindVerifiedCommandTowerReadClaimsV3(proof, ticket, actor), proof);
  assert.equal(bindVerifiedCommandTowerReadClaimsV3(proof, request, actor), null);
  for (const key of Object.keys(selection)) {
    const changed = { ...ticket, resource: { kind: 'ticket', selection: { ...selection, [key]: 'different' } } };
    assert.equal(bindVerifiedCommandTowerReadClaimsV3(proof, changed, actor), null);
  }
});
