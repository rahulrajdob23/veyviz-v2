import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { ClientSession, Model } from 'mongoose';
import { z } from 'zod';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import type { AlertEntity } from '../models/alert.model';
import type { VerifiedAlertUpload } from '../uploads/alert-media-upload-grant.service';
import { ref } from './response-policy.contract';
import type { GenericHttpAdmissionInput } from './response-policy-v2-generic-admission';

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const fixtureScope = z.object({
  tenantId: ref, siteId: ref, registryId: ref, principalId: ref, eventId: ref,
  alertTypeRevision: hash, bindingDigest: hash, expiresAtMs: z.number().int().positive().safe(),
}).strict();
const exactBodyPermit = fixtureScope.extend({ inputHash: hash });
const verifiedSnapshotPermit = fixtureScope.extend({
  envelopeHash: hash,
  snapshotMd5Base64: z.string().regex(/^[A-Za-z0-9+/]{22}==$/u),
});
const permitSchema = z.union([exactBodyPermit, verifiedSnapshotPermit]);
type FixtureConfig = z.infer<typeof permitSchema>;
export type TicketingNotificationFixturePermit = z.infer<typeof exactBodyPermit>;

const location = z.object({ id: ref }).strict();
const fixtureEnvelope = z.object({
  alertId: ref, type: ref, severity: ref, category: ref,
  camera: location, floor: location, zone: location, timestamp: z.number().int().positive().safe(),
  snapshot: z.object({ uploadGrantId: z.string().uuid(), sizeBytes: z.number().int().positive().safe() }).strict(),
}).strict();

// The upload grant and observation time vary at run time. Approve every other field in advance.
function fixtureEnvelopeDigest(tenantId: string, { timestamp: _timestamp, snapshot, ...fixed }: z.infer<typeof fixtureEnvelope>) {
  return ruleEpisodeHash(['ticketing-fixture-envelope.v1', tenantId, { ...fixed, snapshot: { sizeBytes: snapshot.sizeBytes } }]);
}

export function ticketingFixtureEnvelopeHash(tenantId: string, body: unknown) {
  const parsed = fixtureEnvelope.safeParse(body);
  return parsed.success ? fixtureEnvelopeDigest(tenantId, parsed.data) : undefined;
}

export function bindTicketingFixtureUpload(permit: FixtureConfig, source: GenericHttpAdmissionInput | undefined,
  body: unknown, snapshot: VerifiedAlertUpload | undefined): TicketingNotificationFixturePermit {
  if ('inputHash' in permit) return permit;
  const parsed = fixtureEnvelope.safeParse(body);
  const { envelopeHash, snapshotMd5Base64, ...scope } = permit;
  if (!source || !parsed.success || !snapshot ||
      fixtureEnvelopeDigest(permit.tenantId, parsed.data) !== envelopeHash ||
      snapshot.grant.id !== parsed.data.snapshot.uploadGrantId || snapshot.sizeBytes !== parsed.data.snapshot.sizeBytes ||
      snapshot.contentType !== 'image/jpeg' || snapshot.md5Base64 !== snapshotMd5Base64) {
    throw new ConflictException('ticketing_notification_fixture_upload_conflict');
  }
  return { ...scope, inputHash: source.inputHash };
}

const dispositionSchema = z.object({
  principalId: ref, inputHash: hash, cameraIdentityHash: hash,
  incidentId: ref, decisionId: ref, originDigest: hash,
}).strict();
export type TicketingNotificationIsolation = z.infer<typeof dispositionSchema>;

export function ticketingNotificationFixture(eventId?: string, principalId?: string, tenantId?: string) {
  const raw = process.env.ALERTS_TICKETING_NOTIFICATION_FIXTURE;
  if (raw === undefined) return undefined;
  try {
    const permit = permitSchema.parse(JSON.parse(raw));
    if (permit.tenantId === tenantId && (permit.eventId === eventId?.trim() || permit.principalId === principalId)) return permit;
    return undefined;
  } catch {
    throw new ServiceUnavailableException('ticketing_notification_fixture_configuration_invalid');
  }
}

export function assertTicketingFixtureSource(permit: FixtureConfig, source: GenericHttpAdmissionInput | undefined,
  siteId: string | undefined, revision: string | undefined) {
  if (!source || source.principalType !== 'client' || source.principalId !== permit.principalId ||
      source.tenantId !== permit.tenantId || source.registryId !== permit.registryId ||
      source.eventId !== permit.eventId || ('inputHash' in permit && source.inputHash !== permit.inputHash) ||
      siteId !== permit.siteId || revision !== permit.alertTypeRevision) {
    throw new ConflictException('ticketing_notification_fixture_scope_conflict');
  }
}

export function verifyTicketingFixtureReplay(alert: AlertEntity, source: GenericHttpAdmissionInput | undefined,
  permit: FixtureConfig | undefined) {
  if (alert.ticketingNotificationIsolation === undefined && permit === undefined) return undefined;
  const stored = dispositionSchema.safeParse(alert.ticketingNotificationIsolation);
  if (!stored.success || !source || source.principalType !== 'client' ||
      source.tenantId !== alert.tenantId || source.registryId !== alert.cameraId ||
      source.eventId !== alert.id || source.occurredAtMs !== alert.ts ||
      source.principalId !== stored.data.principalId || source.inputHash !== stored.data.inputHash ||
      source.cameraIdentityHash !== stored.data.cameraIdentityHash || alert.incidentId !== stored.data.incidentId) {
    throw new ConflictException('ticketing_notification_fixture_replay_conflict');
  }
  return { id: alert.id, incidentId: stored.data.incidentId };
}

export async function ticketingNotificationHeld(alerts: Model<AlertEntity>, tenantId: string, eventId: string, session?: ClientSession) {
  if (ticketingNotificationFixture(eventId, undefined, tenantId)) return true;
  const query = alerts.exists({ tenantId, id: eventId, ticketingNotificationIsolation: { $exists: true } });
  if (session) query.session(session);
  return Boolean(await query.exec());
}
