import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { createConnection, type Model } from 'mongoose';
import { hashDeliveryRecipient } from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import { resolveMobileExperienceMongoConnection } from '../config/mongo.module';
import { MobileOwnerClients } from '../internal-tcp-client';
import { MobileNotificationEntity, MobileNotificationSchema } from '../models/mobile-notification.model';
import { MobilePreferenceEntity, MobilePreferenceSchema } from '../models/mobile-preference.model';
import { MobilePushDeviceEntity, MobilePushDeviceSchema } from '../models/mobile-push-device.model';
import { DeliveryJobEntity, DeliveryJobSchema } from '../models/delivery-job.model';
import { DeliveryAttemptEntity, DeliveryAttemptSchema } from '../models/delivery-attempt.model';
import { DeliveryOutboxService, readMobilePushTrialPolicy, sameMobilePushTrialPolicy, type MobilePushTrialPolicy } from '../services/delivery-outbox.service';
import { MobilePushDeliveryService } from '../services/mobile-push-delivery.service';
import { MobilePushDeviceService } from '../services/mobile-push-device.service';
import { MobilePreferencesService } from '../services/mobile-preferences.service';
import { IamRevocationClient } from '../services/iam-revocation.client';

type ExistingNotificationOwner = {
  policy: MobilePushTrialPolicy;
  notifications: Model<MobileNotificationEntity>;
  jobs: Model<DeliveryJobEntity>;
  attempts: Model<DeliveryAttemptEntity>;
  devices: Pick<MobilePushDeviceService, 'resolveDeliveryTarget'>;
  push: Pick<MobilePushDeliveryService, 'enqueueNotification'>;
  outbox: Pick<DeliveryOutboxService, 'processDueJobs'>;
};

// Owner maintenance only: the mounted policy chooses the tuple; no caller supplies one.
export async function enqueueExistingTrialNotification(owner: ExistingNotificationOwner, now = new Date()) {
  const policy = readMobilePushTrialPolicy(now);
  if (!policy) throw new Error('MOBILE_PUSH_SINGLE_POLICY_REQUIRED');
  if (!sameMobilePushTrialPolicy(owner.policy, policy)) throw new Error('MOBILE_PUSH_SINGLE_POLICY_CHANGED');
  const row = await owner.notifications.findOne({ tenantId: policy.tenantId, notificationId: policy.notificationId });
  if (!row || row.tenantId !== policy.tenantId || row.notificationId !== policy.notificationId ||
    row.sourceDomain !== 'alerts' || row.sourceEventType !== 'alerts.alert.created' || row.resourceType !== 'alert' ||
    row.sourceEventId !== policy.eventId || row.resourceId !== policy.eventId || row.cameraId !== policy.cameraId ||
    !Number.isFinite(new Date(row.occurredAt).getTime()) || new Date(row.occurredAt).getTime() > now.getTime() ||
    !(new Date(row.expiresAt).getTime() > now.getTime())) {
    throw new Error('MOBILE_PUSH_SINGLE_NOTIFICATION_MISMATCH');
  }
  const delivery = {
    tenantId: policy.tenantId, sourceDomain: 'alerts', sourceId: policy.eventId,
    channel: 'push', recipientHash: hashDeliveryRecipient(policy.registrationId),
  };
  const [job, attempt] = await Promise.all([owner.jobs.findOne(delivery), owner.attempts.findOne(delivery)]);
  if (job || attempt) throw new Error('MOBILE_PUSH_SINGLE_DELIVERY_ALREADY_EXISTS');
  const target = await owner.devices.resolveDeliveryTarget({
    tenantId: policy.tenantId, registrationId: policy.registrationId, cameraId: policy.cameraId,
  });
  if (target?.platform !== 'android' || target.principalId !== policy.principalId || target.sessionIdHash !== policy.sessionIdHash) {
    throw new Error('MOBILE_PUSH_SINGLE_REGISTRATION_MISMATCH');
  }
  const result = await owner.push.enqueueNotification({
    tenantId: row.tenantId, eventId: row.sourceEventId, cameraId: row.cameraId!, notificationId: row.notificationId,
    severity: row.severity,
  });
  if (result.queued !== 1) return { queued: 0, processed: 0 };
  const processed = await owner.outbox.processDueJobs();
  return { queued: result.queued, processed: processed.processed };
}

// The CLI has its own process environment; leave the sender parent and its mode unchanged.
export function existingNotificationChildEnvironment(environment: NodeJS.ProcessEnv) {
  const childEnvironment = { ...environment };
  delete childEnvironment.MOBILE_PUSH_DISPATCH_SCOPE;
  delete childEnvironment.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE;
  return childEnvironment;
}

export async function sendExistingNotification() {
  if (require.main !== module) throw new Error('MOBILE_PUSH_SINGLE_CHILD_PROCESS_REQUIRED');
  if (process.argv.length !== 2) throw new Error('MOBILE_PUSH_SINGLE_NO_ARGUMENTS');
  const policy = readMobilePushTrialPolicy();
  if (!policy) throw new Error('MOBILE_PUSH_SINGLE_POLICY_REQUIRED');
  process.env = existingNotificationChildEnvironment(process.env);
  const config = new ConfigService();
  const { uri, dbName } = resolveMobileExperienceMongoConnection(config);
  const connection = createConnection(uri, { dbName, autoIndex: false, autoCreate: false });
  const clients = new MobileOwnerClients();
  try {
    await connection.asPromise();
    const notifications = connection.model(MobileNotificationEntity.name, MobileNotificationSchema);
    const preferences = connection.model(MobilePreferenceEntity.name, MobilePreferenceSchema);
    const registrations = connection.model(MobilePushDeviceEntity.name, MobilePushDeviceSchema) as unknown as ConstructorParameters<typeof MobilePushDeviceService>[0];
    const jobs = connection.model(DeliveryJobEntity.name, DeliveryJobSchema);
    const attempts = connection.model(DeliveryAttemptEntity.name, DeliveryAttemptSchema);
    const indexes = await jobs.collection.indexes();
    if (!indexes.some(index => index.unique === true && !index.sparse && !index.partialFilterExpression && index.key && Object.keys(index.key).length === 2 && index.key.tenantId === 1 && index.key.idempotencyKey === 1)) {
      throw new Error('MOBILE_PUSH_SINGLE_DEDUP_INDEX_REQUIRED');
    }
    const outbox = new DeliveryOutboxService(jobs, attempts, { automaticDrain: false, trialPolicy: Object.freeze(policy) });
    const devices = new MobilePushDeviceService(registrations);
    const push = new MobilePushDeliveryService(config, devices, new IamRevocationClient(clients), outbox, new MobilePreferencesService(preferences));
    const result = await enqueueExistingTrialNotification({ policy, notifications, jobs, attempts, devices, push, outbox });
    console.log(JSON.stringify({ event: 'mobile_push_single_existing_notification', ...result, providerAcceptanceProven: false, freshEventAutomaticDeliveryProven: false }));
  } finally {
    await Promise.allSettled([clients.onModuleDestroy(), connection.close()]);
  }
}

if (require.main === module) void sendExistingNotification().catch(error => {
  const code = error instanceof Error && /^MOBILE_PUSH_SINGLE_[A-Z_]+$/.test(error.message)
    ? error.message : 'MOBILE_PUSH_SINGLE_OWNER_OPERATION_FAILED';
  console.error(JSON.stringify({ event: 'mobile_push_single_existing_notification_failed', code }));
  process.exitCode = 1;
});
