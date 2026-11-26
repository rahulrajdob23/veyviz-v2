import { ClientProxyFactory, Transport, type ClientProxy } from '@nestjs/microservices';
import { of, throwError } from 'rxjs';
import { verifyTicketingOpenReadV3, TICKETING_OPEN_RESERVATION_V3 } from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import { GENERIC_LEDGER_OPENING_COMMAND } from '@veyviz/contracts/dist/generic-staff-opening-v1';
import { readAlertsGenericIncidentTaskOpening, readAlertsTicketingGenericOpening, readAlertsTicketingNativeOpening, readAlertsTicketOpeningReservation } from './incident-task-opening.client';

const keyFile = '/fixture/pair-key';
const caFile = process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() || '/run/internal-http-pki/internal-http-ca.crt';
const key = 'fixture-only-Alerts-Ledger-pair-key';
const ca = Buffer.from('fixture-CA');
const tenantId = 'rameez-supermarket';
const opening = {
  incidentId: 'incident', siteId: 'site', registryId: 'registry', sourceKind: 'generic_alert' as const,
  sourceActionableId: 'actionable', openingAlertId: 'alert', sourceEventId: 'alert',
  sourceActionableHash: 'a'.repeat(64), admissionDigest: 'b'.repeat(64), catalogBindingDigest: 'c'.repeat(64),
};
const lookup = {
  tenantId, incidentId: opening.incidentId, siteId: opening.siteId, registryId: opening.registryId,
  sourceActionableId: opening.sourceActionableId, decisionId: 'decision', decisionRevision: 1,
  reservationId: 'reservation', reservationDigest: 'd'.repeat(64), workspaceGeneration: 1,
};
const input = { incidentId: opening.incidentId, sourceActionableId: opening.sourceActionableId, allowedCameraIds: [opening.registryId] };
const fact = {
  tenantId, version: 1 as const, workspaceGeneration: 1, opening,
  display: { typeKey: 'test', typeLabel: 'Test', category: 'operational' as const, severity: 'high' as const,
    occurredAtMs: 1, receivedAtMs: 1, timeAssurance: 'bounded' as const },
  evidence: { available: false as const, reason: 'source_media_unavailable' as const },
};

function fixture() {
  jest.replaceProperty(process, 'env', {
    ...process.env, LEDGER_FACT_INTERNAL_TOKEN_FILE: keyFile,
    TICKETING_GROUP_ROUTING_ENABLED: 'true', TICKETING_STAFF_GROUPS_TENANT_ID: tenantId,
    ALERTS_SERVICE_HOST: 'legacy-alerts', ALERTS_SERVICE_PORT: '7001', ALERTS_SERVICE_TLS_ENABLED: 'false',
    ALERTS_TICKETING_TLS_ENABLED: 'true', ALERTS_TICKETING_TLS_PORT: '7442',
  });
  const fs = require('node:fs') as typeof import('node:fs');
  const originalExists = fs.existsSync;
  const originalRead = fs.readFileSync;
  jest.spyOn(fs, 'existsSync').mockImplementation(path => String(path) === caFile || originalExists(path));
  const read = jest.spyOn(fs, 'readFileSync').mockImplementation((path, options) => {
    if (String(path) === keyFile) return key;
    if (String(path) === caFile) return ca;
    return originalRead(path, options);
  });
  const send = jest.fn(), close = jest.fn().mockResolvedValue(undefined);
  const create = jest.spyOn(ClientProxyFactory, 'create').mockReturnValue({send, close} as unknown as ClientProxy);
  return {send, close, create, read};
}

describe('Ledger reverse Ticketing reads', () => {
  afterEach(() => jest.restoreAllMocks());

  it('uses certificate-verified TLS on the dedicated Alerts listener for both reverse commands', async () => {
    const f = fixture();
    f.send.mockReturnValueOnce(of({status: 'unavailable', lookup})).mockReturnValueOnce(of(fact));
    await expect(readAlertsTicketOpeningReservation(lookup)).resolves.toEqual({status: 'unavailable', lookup});
    await expect(readAlertsTicketingGenericOpening(tenantId, input)).resolves.toEqual(fact);
    expect(f.create).toHaveBeenCalledTimes(2);
    for (const [options] of f.create.mock.calls) {
      expect(options).toEqual({transport: Transport.TCP, options: {host: 'alerts-service', port: 7442,
        tlsOptions: {ca: [ca], minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: 'alerts-service'}}});
    }
    const command = TICKETING_OPEN_RESERVATION_V3.readReservation.command;
    expect(f.send.mock.calls[0][0]).toEqual({cmd: command});
    expect(verifyTicketingOpenReadV3(f.send.mock.calls[0][1], command, key)).toEqual(lookup);
    expect(f.send).toHaveBeenLastCalledWith({cmd: GENERIC_LEDGER_OPENING_COMMAND}, {tenantId, internalToken: key, body: input});
    expect(f.close).toHaveBeenCalledTimes(2);
  });

  it('refuses missing opt-in, bad port, or foreign scope without opening a client', async () => {
    const f = fixture();
    const original = process.env;
    for (const changes of [
      {ALERTS_TICKETING_TLS_ENABLED: undefined, ALERTS_SERVICE_TLS_ENABLED: 'true', INTERNAL_SERVICE_TLS_ENABLED: 'true'},
      {ALERTS_TICKETING_TLS_PORT: undefined}, {ALERTS_TICKETING_TLS_PORT: '7001'},
      {ALERTS_SERVICE_PORT: '7442'}, {TICKETING_STAFF_GROUPS_TENANT_ID: undefined},
      {TICKETING_STAFF_GROUPS_TENANT_ID: 'other-tenant'},
    ]) {
      process.env = {...original, ...changes};
      await expect(readAlertsTicketOpeningReservation(lookup)).rejects.toThrow('ticketing_alerts_tls_unavailable');
      await expect(readAlertsTicketingGenericOpening(tenantId, input)).rejects.toThrow('ticketing_alerts_tls_unavailable');
    }
    expect(f.read.mock.calls.filter(([path]) => String(path) === keyFile || String(path) === caFile)).toEqual([]);
    expect(f.create).not.toHaveBeenCalled();
  });

  it('closes a failed dedicated TLS call with no retry on the legacy port', async () => {
    const f = fixture();
    f.send.mockReturnValue(throwError(() => new Error('fixture peer rejected')));
    await expect(readAlertsTicketOpeningReservation(lookup)).rejects.toThrow('fixture peer rejected');
    expect(f.create).toHaveBeenCalledTimes(1);
    expect(f.close).toHaveBeenCalledTimes(1);
  });

  it('uses only the private purpose-bound native read and rejects a mismatched native result', async () => {
    const f = fixture();
    const decisionId = 'ticket-native-v3:' + 'a'.repeat(64);
    const nativeLookup = { ...lookup, decisionId, sourceActionableId: decisionId };
    const nativeSource = { ...fact, opening: { ...fact.opening, sourceActionableId: decisionId } };
    const result = { status: 'available', lookup: nativeLookup, source: nativeSource };
    f.send.mockReturnValueOnce(of(result)).mockReturnValueOnce(of({ ...result, lookup: { ...nativeLookup, siteId: 'other' } }));
    await expect(readAlertsTicketingNativeOpening(nativeLookup)).resolves.toEqual(nativeSource);
    await expect(readAlertsTicketingNativeOpening(nativeLookup)).rejects.toThrow('ticketing_native_opening_unavailable');
    await expect(readAlertsTicketingNativeOpening({ ...nativeLookup, sourceActionableId: 'bad' }))
      .rejects.toThrow('ticketing_native_opening_unavailable');

    const { command } = TICKETING_OPEN_RESERVATION_V3.readNativeSource;
    for (const [messagePattern, proof] of f.send.mock.calls) {
      expect(messagePattern).toEqual({ cmd: command });
      expect(verifyTicketingOpenReadV3(proof, command, key)).toEqual(nativeLookup);
    }
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.close).toHaveBeenCalledTimes(2);
    expect(f.create).toHaveBeenLastCalledWith({ transport: Transport.TCP, options: { host: 'alerts-service', port: 7442,
      tlsOptions: { ca: [ca], minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: 'alerts-service' } } });
  });

  it('keeps the existing generic owner read on its original configured TLS endpoint', async () => {
    const f = fixture();
    process.env.ALERTS_SERVICE_TLS_ENABLED = 'true';
    f.send.mockReturnValue(of(fact));
    await expect(readAlertsGenericIncidentTaskOpening(tenantId, input)).resolves.toEqual(fact);
    expect(f.create).toHaveBeenCalledWith({transport: Transport.TCP, options: {host: 'legacy-alerts', port: 7001,
      tlsOptions: {ca: [ca], minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: 'legacy-alerts'}}});
  });
});
