import {SourceLegacyGate} from '../notification-decisions/source-owner/source-legacy-gate';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import type { ClientSession, Model } from 'mongoose';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  buildDeliveryAttemptRecord,
  classifyDeliveryProviderStatus,
  deliveryExpiresAt,
  deliveryFailureReason,
  deliveryRetryAfter,
  DeliveryProviderError,
  isRetryableDeliveryError,
  maskDeliveryRecipient,
  sanitizeDeliveryProofText,
  summarizeDeliveryPayload,
  toCustomerDeliveryState,
  type CustomerDeliveryState,
  DELIVERY_JOB_STATUSES,
  DELIVERY_RESEND_STATUSES,
  DELIVERY_RETRY_MUTATION_STATUSES,
  type DeliveryChannel,
  type DeliveryJobStatus,
  type DeliveryMessagePayload,
  type DeliveryProvider,
  type DeliverySourceDomain,
} from '@veyviz/shared/dist/domain/delivery-outbox';
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from '@veyviz/shared/dist/domain/adaptive-poller';
// Server-only, so it is not on the `@veyviz/shared` barrel: that barrel is bundled into the
// browser and re-exporting a module that reaches Node `crypto` drags the polyfill in with it.
import { hashDeliveryRecipient, deliveryStorageIdempotencyKey } from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import { DeliveryAttemptEntity } from '../models/delivery-attempt.model';
import type { MetaDeliveryStatus } from './meta-delivery-callback';
import { DeliveryJobEntity } from '../models/delivery-job.model';
import {I4DeliveryReferenceSchema,type I4DeliveryReference} from '../notification-decisions/notification-recipient-authority';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import type { buildTicketTransitionDelivery } from '../notification-decisions/ticket-transition-delivery';
import { touchActiveAlertsTenant } from '../notification-decisions/alerts-tenant-fence';
import type { PolicyTransaction } from '../response-policy/response-policy.contract';
import {
  TICKET_ESCALATION_ATTEMPT_KIND, TICKET_ESCALATION_JOB_STATUS, smtpRejectionCode,
  type TicketEscalationJobV3, type TicketEscalationNativeAttempt, type TicketEscalationSmtpEvidence,
} from './ticket-escalation-native';
import {
  type AlertDeliveryProvider,
  type AlertDeliveryProviderAdapter,
} from '../models/delivery-provider';

export type EnqueueDeliveryJobInput = {
  tenantId: string;
  sourceDomain: DeliverySourceDomain;
  sourceId: string;
  recipient: string;
  recipientLabel?: string;
  channel: DeliveryChannel;
  provider: AlertDeliveryProvider;
  idempotencyKey: string;
  payload: Record<string, unknown> | DeliveryMessagePayload;
  maxAttempts?: number;
};

export type PreparedTicketTransitionDelivery =
  Extract<ReturnType<typeof buildTicketTransitionDelivery>, { status: 'ready' }>['input'];

export type TicketTransitionOutboxIntentV3 =
  Omit<PreparedTicketTransitionDelivery, 'targetPrincipalIds'> & {
    readonly version: 3;
    readonly kind: 'alerts.ticket-transition.intent.v3';
    readonly targetPrincipalId: string;
    readonly intentKey: string;
    readonly bindingHash: string;
  };

export type RetryDeliveryJobsInput = {
  tenantId: string;
  sourceDomain?: DeliverySourceDomain;
  sourceId?: string;
  deliveryJobId?: string;
  retryAfter?: Date;
};

export type ListDeliveryJobsInput = {
  tenantId: string;
  sourceDomain?: DeliverySourceDomain;
  sourceId?: string;
  sourceIds?: string[];
  deliveryJobId?: string;
  status?: DeliveryJobStatus;
  channel?: DeliveryChannel;
  provider?: AlertDeliveryProvider;
};

export type AuthenticatedProviderDeliveryCallbackInput = {
  tenantId: string;
  providerMessageId: string;
  state: 'delivered' | 'read';
  occurredAt: Date;
  callbackKeyId: string;
};

export type ResendDeliveryJobInput = {
  tenantId: string;
  deliveryJobId: string;
};

type DeliveryJobRecord = DeliveryJobEntity & { _id?: unknown };
const ticketJobKind = 'ticketing.v3.native-job';
type TicketJobLink = { jobId: string; bindingHash: string };
type TicketClaim = { status: 'ticket_claimed'; jobId: string; attemptKey: string };
type TicketOutcome = {
  state: 'retry' | 'accepted' | 'failed' | 'unknown';
  providerMessageId?: string;
};

/** Private owner wrapper around the actual claimed-job call and its outcome persistence. */
export interface I4ProviderExecutionOwner {
  execute(job: DeliveryJobEntity & { _id?: unknown }, invoke: () => Promise<void>): Promise<'invoked' | 'held' | 'reconcile'>;
  reconcile(job: DeliveryJobEntity & { _id?: unknown }): Promise<void>;
  beforeProviderCall(job: DeliveryJobEntity & { _id?: unknown }): void;
}


type DurableAdapter = AlertDeliveryProviderAdapter<Record<string, unknown>> & {
  supportsProviderIdempotency?: boolean;
  sendWithIdempotencyKey?: (
    payload: Record<string, unknown>,
    providerRequestKey: string,
  ) => Promise<{ providerMessageId?: string }>;
};

type RegisteredAdapter = {
  adapter: DurableAdapter;
  supportsProviderIdempotency: boolean;
};

const INDETERMINATE_FAILURE =
  'Provider acceptance is indeterminate after worker lease expiry; automatic retry blocked to prevent duplicate delivery';

@Injectable()
export class DeliveryOutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeliveryOutboxService.name);
  private readonly adapters = new Map<string, RegisteredAdapter>();
  private readonly ticketClaims = new WeakMap<TicketClaim, {
    job: DeliveryJobRecord; attempt: TicketEscalationNativeAttempt; registration: RegisteredAdapter;
  }>();
  private readonly workerId = randomUUID();
  private readonly workerIntervalMs = this.positiveEnv(
    'NOTIFICATION_DELIVERY_WORKER_INTERVAL_MS',
    5_000,
  );
  private readonly workerLeaseMs = this.positiveEnv(
    'NOTIFICATION_DELIVERY_WORKER_LEASE_MS',
    30_000,
  );
  private readonly workerBatchSize = this.positiveEnv(
    'NOTIFICATION_DELIVERY_WORKER_BATCH_SIZE',
    10,
  );
  private poller?: AdaptivePoller;
  private drainRequested = false;
  private draining = false;

  constructor(
    @InjectModel(DeliveryJobEntity.name)
    private readonly jobModel: Model<DeliveryJobEntity>,
    @InjectModel(DeliveryAttemptEntity.name)
    private readonly attemptModel: Model<DeliveryAttemptEntity>,
  ) {this.legacyGate=new SourceLegacyGate(this.jobModel.db);}

  onModuleInit() {
    // Retry/recovery cadence only: enqueueAndSend and registerAdapter drain directly, so
    // backing this timer off when the outbox is empty does not delay any send.
    this.poller = startAdaptivePoller(
      {
        activeIntervalMs: this.workerIntervalMs,
        maxIdleIntervalMs: Math.max(this.workerIntervalMs, 30_000),
      },
      () => this.drainOnce(),
    );
    this.requestDrain();
  }

  onModuleDestroy() {
    this.poller?.stop();
    this.poller = undefined;
  }

  /** Resolves true when the pass claimed at least one job, which holds the active cadence. */
  private async drainOnce(): Promise<boolean> {
    try {
      const { processed } = await this.processDueJobs();
      return processed > 0;
    } catch (error) {
      this.logger.error(
        `Delivery worker drain failed: ${deliveryFailureReason(error)}`,
      );
      return false;
    }
  }

  registerAdapter<TPayload extends Record<string, unknown>>(
    adapter: AlertDeliveryProviderAdapter<TPayload>,
    options: {
      supportsProviderIdempotency?: boolean;
    } = {},
  ) {
    const durable = adapter as DurableAdapter;
    const supportsProviderIdempotency = Boolean(
      (options.supportsProviderIdempotency ?? durable.supportsProviderIdempotency) &&
      typeof durable.sendWithIdempotencyKey === 'function',
    );
    this.adapters.set(this.adapterKey(adapter.channel, adapter.provider), {
      adapter: durable,
      supportsProviderIdempotency,
    });
    this.requestDrain();
  }

  async enqueueAndSend(
    input: EnqueueDeliveryJobInput,
    adapter: AlertDeliveryProviderAdapter,
    now = new Date(),
  ): Promise<DeliveryJobRecord> {
    this.registerAdapter(adapter);
    const {record}=input.sourceDomain==='alerts'?await this.withLegacyGate(input.tenantId,'enqueue',async(session,allowed)=>{
      if(!allowed)throw new ServiceUnavailableException('legacy_cutover_admission_held');return this.enqueue(input,now,undefined,session);
    },input.sourceId):await this.enqueue(input,now);
    this.requestDrain();
    return record;
  }

  private legacyGate?:{legacyAdmissionInSession(session:ClientSession,tenantId:string,mode:'enqueue'|'attempt'|'retry',eventId?:string):Promise<boolean>};
  registerLegacyCutoverGate(gate:{legacyAdmissionInSession(session:ClientSession,tenantId:string,mode:'enqueue'|'attempt'|'retry',eventId?:string):Promise<boolean>}){this.legacyGate=gate;}
  private async withLegacyGate<T>(tenantId:string,mode:'enqueue'|'attempt'|'retry',work:(session:ClientSession|undefined,allowed:boolean)=>Promise<T>,eventId?:string):Promise<T>{
    if(!this.legacyGate)return work(undefined,true);
    const session=await this.jobModel.db.startSession();try{
      const result=await session.withTransaction(async()=>{const allowed=await this.legacyGate!.legacyAdmissionInSession(session,tenantId,mode,eventId);
        return {value:await work(session,allowed),completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('legacy_cutover_commit_unconfirmed');return result.value;
    }finally{await session.endSession();}
  }

  private i4AttemptGuard?: (job:DeliveryJobRecord)=>Promise<'eligible'|'denied'|'unavailable'>;
  private i4ProviderExecutionOwner?: I4ProviderExecutionOwner;
  registerI4ProviderExecutionOwner(owner: I4ProviderExecutionOwner) { this.i4ProviderExecutionOwner = owner; }

  registerI4AttemptGuard(guard:(job:DeliveryJobRecord)=>Promise<'eligible'|'denied'|'unavailable'>){this.i4AttemptGuard=guard;}

  /** Owner-only durable admission: never starts a provider send. Tagged jobs remain held until the composite guard is installed. */
  async enqueueI4Intent(input: EnqueueDeliveryJobInput, rawReference: unknown, now = new Date()): Promise<DeliveryJobRecord> {
    const reference=I4DeliveryReferenceSchema.parse(rawReference);
    if(input.sourceDomain!=='alerts'||input.sourceId!==reference.decisionKey||input.idempotencyKey!==reference.decisionKey||
      (input.channel!=='email'&&input.channel!=='whatsapp'))throw new BadRequestException('Invalid notification intent identity');
    return (await this.enqueue(input,now,reference)).record;
  }

  /** The composed owner may atomically fence its local cut and routing with this enqueue. */
  async enqueueI4IntentInSession(input: EnqueueDeliveryJobInput, rawReference: unknown, session: ClientSession, now = new Date()): Promise<DeliveryJobRecord> {
    if(!session.inTransaction())throw new ServiceUnavailableException('Notification owner transaction required');
    const reference=I4DeliveryReferenceSchema.parse(rawReference);
    if(input.sourceDomain!=='alerts'||input.sourceId!==reference.decisionKey||input.idempotencyKey!==reference.decisionKey||
      (input.channel!=='email'&&input.channel!=='whatsapp'))throw new BadRequestException('Invalid notification intent identity');
    return (await this.enqueue(input,now,reference,session)).record;
  }

  /** Builds the native outbox handoff only. Current job rows require an executable provider and retry state. */
  prepareTicketTransitionIntentsInSession(
    input: PreparedTicketTransitionDelivery, session: ClientSession,
  ): readonly TicketTransitionOutboxIntentV3[] {
    if (!session.inTransaction() || Reflect.get(session, 'client') !== this.jobModel.db.getClient()) {
      throw new ServiceUnavailableException('Ticket transition outbox transaction required');
    }
    const { targetPrincipalIds, ...transition } = input;
    const media = transition.ownerMedia;
    if (media?.version !== 1 || media.tenantId !== transition.tenantId ||
      media.alertId !== transition.parentAlertId || media.cameraId !== transition.registryId) {
      throw new BadRequestException('Invalid ticket transition outbox media identity');
    }
    if (transition.sourceDomain !== 'alerts' || !Array.isArray(targetPrincipalIds) ||
      targetPrincipalIds.length < 1 || targetPrincipalIds.length > 500 ||
      (transition.notificationKind === 'ticket_direct_assign' && targetPrincipalIds.length !== 1) ||
      new Set(targetPrincipalIds).size !== targetPrincipalIds.length ||
      !targetPrincipalIds.every(target => ref.safeParse(target).success)) {
      throw new BadRequestException('Invalid ticket transition outbox targets');
    }

    const kind = 'alerts.ticket-transition.intent.v3';
    const { tenantId, siteId, registryId, incidentId, assignedGroupId, staffGroupRevision, policyRevision,
      sourceDomain, sourceId, parentAlertId, sourceEventId, eventId, cycleId, eventVersion, commandId,
      action, severity, notificationKind, pushEligible } = transition;
    return [...targetPrincipalIds].sort().map(targetPrincipalId => {
      const binding = {
        version: 3, kind, tenantId, siteId, registryId, incidentId, assignedGroupId, staffGroupRevision, policyRevision,
        sourceDomain, sourceId, parentAlertId, sourceEventId, eventId, cycleId, eventVersion, commandId,
        action, severity, notificationKind, pushEligible, targetPrincipalId,
        ownerMedia: { version: 1, tenantId, alertId: parentAlertId, cameraId: registryId },
      } as const;
      const intentKey = ruleEpisodeHash([kind, tenantId, sourceId, targetPrincipalId]);
      return { ...binding, intentKey, bindingHash: ruleEpisodeHash(binding) };
    });
  }

  async claimTicketEscalationInSession(attempt: TicketEscalationNativeAttempt, tx: PolicyTransaction, now = new Date()) {
    if (!this.ticketEscalationEnabled()) return { status: 'held', reason: 'feature_disabled' } as const;
    const session = tx.session;
    if (!session?.inTransaction() || Reflect.get(session, 'client') !== this.jobModel.db.getClient()) {
      throw new ServiceUnavailableException('Ticket escalation outbox transaction required');
    }
    if (attempt.kind !== TICKET_ESCALATION_ATTEMPT_KIND || attempt.version !== 3 ||
      attempt.provider !== 'smtp' || attempt.channel !== 'email' || attempt.sourceDomain !== 'alerts' ||
      !/^[a-f0-9]{64}$/.test(attempt.attemptKey) || !/^[a-f0-9]{64}$/.test(attempt.bindingHash)) {
      throw new BadRequestException('Invalid ticket escalation attempt');
    }
    const registration = this.ticketSmtpRegistration(attempt.providerConfigRevision);
    if (!registration) return { status: 'held', reason: 'provider_configuration_unavailable' } as const;
    const { tenantId, attemptKey, bindingHash, sourceId, parentAlertId } = attempt;
    const idempotencyKey = `ticket-v3:${attemptKey}`;
    const scope = { tenantId, idempotencyKey, status: TICKET_ESCALATION_JOB_STATUS };
    const link = await tx.get<TicketJobLink>(ticketJobKind, attemptKey);
    if (link && link.bindingHash !== bindingHash) return { status: 'held', reason: 'attempt_binding_changed' } as const;
    const retained = await this.jobModel.findOne(scope).session(session).lean().exec();
    if ((link && (!retained || String(retained._id) !== link.jobId)) || (!link && retained)) {
      return { status: 'held', reason: 'attempt_custody_unavailable' } as const;
    }
    if (retained) {
      const fact = retained.ticketV3;
      if (!fact || fact.version !== 3 || fact.attemptKey !== attemptKey || fact.bindingHash !== bindingHash) {
        return { status: 'held', reason: 'attempt_custody_unavailable' } as const;
      }
      if (fact.state === 'invoking' && retained.claimExpiresAt && retained.claimExpiresAt <= now) {
        await this.settleTicketEscalationInSession(retained, { state: 'unknown' }, now, session);
        return { status: 'unknown' } as const;
      }
      if (fact.state !== 'retry' || !retained.retryAfter || retained.retryAfter > now) {
        return { status: fact.state } as const;
      }
    }

    const claimToken = `${this.workerId}:${randomUUID()}`;
    const attemptNumber = (retained?.attemptCount ?? 0) + 1;
    const expiresAt = deliveryExpiresAt(now);
    const lease = {
      claimToken, claimedAt: now, claimExpiresAt: new Date(now.getTime() + this.workerLeaseMs),
      providerAcceptanceState: 'pending', attemptCount: attemptNumber,
    };
    const ticketV3: TicketEscalationJobV3 = {
      version: 3, kind: TICKET_ESCALATION_ATTEMPT_KIND, attemptKey, bindingHash, parentAlertId, state: 'invoking',
    };
    const job = retained
      ? await this.jobModel.findOneAndUpdate({ ...scope, _id: retained._id, 'ticketV3.state': 'retry' },
        { $set: { ...lease, ticketV3 } }, { new: true, session }).lean().exec()
      : (await this.jobModel.create([{
        ...scope, ...lease, ticketV3, sourceDomain: 'alerts', sourceId, channel: 'email', provider: 'smtp',
        recipientHash: hashDeliveryRecipient(attempt.payload.to), recipientMasked: maskDeliveryRecipient(attempt.payload.to),
        recipientLabel: 'Email recipient', recipientResolvedAt: now, providerRequestKey: this.providerRequestKey(idempotencyKey),
        // Never persist an executable payload readable by a previous worker image.
        payload: { kind: TICKET_ESCALATION_ATTEMPT_KIND }, maxAttempts: 5, expiresAt,
      }], { session }))[0];
    if (!job) throw new ServiceUnavailableException('Ticket escalation claim changed');
    const record = this.toPlain(job);
    const jobId = String(record._id);
    if (!link) await tx.append(ticketJobKind, attemptKey, { jobId, bindingHash });
    await this.attemptModel.create([{
      ...buildDeliveryAttemptRecord({ job: { ...record, provider: 'smtp' }, attemptNumber, status: 'sending', expiresAt, now }),
      deliveryJobId: jobId, attemptNumber, claimToken, providerAcceptanceState: 'pending',
    }], { session });
    const claim: TicketClaim = { status: 'ticket_claimed', jobId, attemptKey };
    this.ticketClaims.set(claim, { job: record, attempt, registration });
    return claim;
  }

  async executeTicketEscalationClaim(claim: TicketClaim) {
    const prepared = this.ticketClaims.get(claim);
    if (!prepared) return { status: 'held', reason: 'claim_unavailable' } as const;
    this.ticketClaims.delete(claim);
    const { job, attempt, registration } = prepared;
    if (!this.ticketEscalationEnabled() ||
      this.ticketSmtpRegistration(attempt.providerConfigRevision) !== registration ||
      !job.claimExpiresAt || job.claimExpiresAt.getTime() <= Date.now()) {
      return { status: 'held', reason: 'claim_unavailable' } as const;
    }
    const durable = await this.jobModel.findOne({
      _id: job._id, tenantId: job.tenantId, status: TICKET_ESCALATION_JOB_STATUS,
      claimToken: job.claimToken, 'ticketV3.state': 'invoking', 'ticketV3.bindingHash': attempt.bindingHash,
      claimExpiresAt: { $gt: new Date() },
    }).select({ _id: 1 }).readConcern('majority').lean().exec();
    if (!durable || !this.ticketEscalationEnabled() ||
      this.ticketSmtpRegistration(attempt.providerConfigRevision) !== registration ||
      job.claimExpiresAt.getTime() <= Date.now()) {
      return { status: 'held', reason: 'claim_unavailable' } as const;
    }
    let outcome: TicketOutcome;
    try {
      const returned = await registration.adapter.send(attempt.payload) as TicketEscalationSmtpEvidence;
      const accepted = returned?.smtpAcceptedRecipient;
      outcome = typeof accepted === 'string' && hashDeliveryRecipient(accepted) === job.recipientHash
        ? { state: 'accepted', providerMessageId: returned.providerMessageId } : { state: 'unknown' };
    } catch (error) {
      const code = smtpRejectionCode(error);
      outcome = { state: code === undefined ? 'unknown' : code < 500 && job.attemptCount < job.maxAttempts ? 'retry' : 'failed' };
    }
    const finishedAt = new Date();
    const session = await this.jobModel.db.startSession();
    try {
      const complete = await session.withTransaction(async () => {
        await touchActiveAlertsTenant(this.jobModel.db, session, job.tenantId);
        await this.settleTicketEscalationInSession(job, outcome, finishedAt, session);
        return true;
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10_000 });
      if (complete !== true) throw new ServiceUnavailableException('Ticket escalation outcome unconfirmed');
      return { status: outcome.state } as const;
    } finally { await session.endSession(); }
  }

  private ticketSmtpRegistration(revision: string) {
    const registration = this.adapters.get(this.adapterKey('email', 'smtp'));
    return revision && registration && Reflect.get(registration.adapter, 'ticketEscalationSmtpConfigRevision') === revision ? registration : undefined;
  }

  private ticketEscalationEnabled() {
    return process.env.TICKETING_GROUP_ROUTING_ENABLED === 'true' &&
      process.env.ALERTS_NOTIFICATION_NO_SEND_ENABLED !== 'true' &&
      process.env.ALERTS_NOTIFICATION_PROVIDER_MODE === 'live';
  }

  private async settleTicketEscalationInSession(job: DeliveryJobRecord, outcome: TicketOutcome, now: Date, session: ClientSession) {
    const { state, providerMessageId } = outcome;
    const providerAcceptanceState = state === 'accepted' ? 'accepted' : state === 'unknown' ? 'indeterminate' : 'rejected';
    const matching = { tenantId: job.tenantId, claimToken: job.claimToken };
    const attempt = await this.attemptModel.updateOne({
      ...matching, deliveryJobId: String(job._id), attemptNumber: job.attemptCount, status: 'sending',
    }, { $set: { status: state === 'accepted' ? 'sent' : 'failed', providerAcceptanceState,
      ...(providerMessageId ? { providerMessageId } : {}) } }, { session }).exec();
    if (attempt.matchedCount !== 1) throw new ServiceUnavailableException('Ticket escalation attempt changed');
    const changed = await this.jobModel.updateOne({
      ...matching, _id: job._id, status: TICKET_ESCALATION_JOB_STATUS, 'ticketV3.state': 'invoking',
    }, { $set: { 'ticketV3.state': state, providerAcceptanceState,
      ...(providerMessageId ? { providerMessageId } : {}),
      ...(state === 'retry' ? { retryAfter: deliveryRetryAfter(job.attemptCount, now) } : {}),
      ...(state === 'accepted' ? { acceptedAt: now } : {}) },
    $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' } }, { session }).exec();
    if (changed.matchedCount !== 1) throw new ServiceUnavailableException('Ticket escalation claim changed');
  }

  async retryForTenant(input: RetryDeliveryJobsInput) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const retryAfter = input.retryAfter ?? new Date();
    const query: Record<string, unknown> = {
      tenantId,
      status: { $in: [...DELIVERY_RETRY_MUTATION_STATUSES] },
      providerAcceptanceState: { $ne: 'indeterminate' },
      payload: { $exists: true },
    };
    if (input.sourceDomain) query.sourceDomain = input.sourceDomain;
    if (input.sourceId?.trim()) query.sourceId = input.sourceId.trim();
    if (input.deliveryJobId?.trim()) query._id = input.deliveryJobId.trim();

    const result = await this.withLegacyGate(tenantId,'retry',async(session,allowed)=>{
      const guarded=allowed?query:{...query,$or:[{sourceDomain:{$ne:'alerts'}},{i4Reference:{$exists:true,$ne:null}}]};
      const update=this.jobModel.updateMany(guarded, {
        $set: {status:'queued',retryAfter,providerAcceptanceState:'not_started',updatedAt:retryAfter},
        $unset: {failureReason:'',providerMessageId:'',providerCallbackAt:'',providerCallbackState:'',providerCallbackAuthenticated:'',
          providerCallbackKeyId:'',providerDeliveredAt:'',providerReadAt:'',deliveryState:'',failedAt:'',claimToken:'',claimedAt:'',claimExpiresAt:''},
      });return this.exec(session?update.session(session):update);
    }, input.sourceId?.trim());
    this.requestDrain();
    return result;
  }

  async listForTenant(input: ListDeliveryJobsInput) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    if (input.sourceIds !== undefined) {
      if (!Array.isArray(input.sourceIds) || input.sourceIds.length > 500 ||
          input.sourceId !== undefined || input.sourceDomain !== 'alerts' ||
          input.sourceIds.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,200}$/.test(id))) {
        throw new BadRequestException('Invalid delivery source IDs');
      }
      if (input.sourceIds.length === 0) return [];
    }
    const query: Record<string, unknown> = { tenantId };
    if (input.deliveryJobId?.trim()) query._id = input.deliveryJobId.trim();
    if (input.sourceDomain) query.sourceDomain = input.sourceDomain;
    if (input.sourceId?.trim()) query.sourceId = input.sourceId.trim();
    if (input.sourceIds) query.sourceId = { $in: [...new Set(input.sourceIds)] };
    if (input.status) query.status = input.status;
    if (input.channel) query.channel = input.channel;
    if (input.provider) query.provider = input.provider;
    const records = await this.exec(this.jobModel.find(query));
    return Array.isArray(records)
      ? records.map(record => this.toPlain(record)).filter(record => record.status !== TICKET_ESCALATION_JOB_STATUS)
        .map(record => this.toDeliveryProof(record))
      : [];
  }

  async summarizeForSources(input: {
    tenantId: string;
    sourceDomain: DeliverySourceDomain;
    sourceIds: string[];
  }) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const sourceIds = [
      ...new Set(
        input.sourceIds.map((sourceId) => sourceId.trim()).filter(Boolean),
      ),
    ];
    const byChannel = {
      email: this.emptyDeliveryStateCounts(),
      whatsapp: this.emptyDeliveryStateCounts(),
    };
    const counts = this.emptyDeliveryStateCounts();
    let deliveryJobs = 0;
    for (let start = 0; start < sourceIds.length; start += 500) {
      const query = this.jobModel
        .find({
          tenantId,
          sourceDomain: input.sourceDomain,
          sourceId: { $in: sourceIds.slice(start, start + 500) },
        })
        .select({
          channel: 1,
          status: 1,
          deliveryState: 1,
          dryRun: 1,
          providerMessageId: 1,
          providerAcceptanceState: 1,
          providerDeliveredAt: 1,
          providerReadAt: 1,
          providerCallbackAuthenticated: 1,
          providerCallbackState: 1,
        })
        .lean();
      const records = await query.exec();
      for (const raw of records) {
        const record = this.toPlain(raw);
        if (record.status === TICKET_ESCALATION_JOB_STATUS) continue;
        const state = toCustomerDeliveryState(record);
        counts[state]++;
        deliveryJobs++;
        if (record.channel === 'email' || record.channel === 'whatsapp') {
          byChannel[record.channel][state]++;
        }
      }
    }
    return { deliveryJobs, counts, byChannel };
  }

  async resendForTenant(
    input: ResendDeliveryJobInput,
    adapter: AlertDeliveryProviderAdapter,
    now = new Date(),
  ) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const deliveryJobId = this.requireNonEmpty(
      input.deliveryJobId,
      'deliveryJobId',
    );
    this.registerAdapter(adapter);
    const record = await this.exec(
      this.jobModel.findOne({
        _id: deliveryJobId,
        tenantId,
        status: { $in: [...DELIVERY_RESEND_STATUSES] },
        providerAcceptanceState: { $ne: 'indeterminate' },
        payload: { $exists: true },
      }),
    );
    if (!record) {
      throw new NotFoundException(
        'delivery job not found for tenant or retry payload expired',
      );
    }
    const retained = this.toPlain(record);
    const snapshot = retained as unknown as Record<string, unknown>;
    const callbackFields = [
      'providerCallbackAt',
      'providerCallbackState',
      'providerCallbackAuthenticated',
      'providerCallbackKeyId',
    ] as const;
    const retryFilter: Record<string, unknown> = {
      _id: deliveryJobId,
      tenantId,
      status: snapshot.status,
      providerAcceptanceState: { $ne: 'indeterminate' },
      updatedAt: snapshot.updatedAt,
      payload: { $exists: true },
    };
    for (const field of callbackFields) {
      retryFilter[field] =
        snapshot[field] === undefined ? { $exists: false } : snapshot[field];
    }
    const matchedCount = await this.withLegacyGate(tenantId, 'retry', async (session, allowed) => {
      if(!allowed&&snapshot.sourceDomain==='alerts'&&!snapshot.i4Reference)throw new ServiceUnavailableException('legacy_cutover_retry_held');
      const update=this.jobModel.updateOne(retryFilter, {
        $set:{status:'queued',retryAfter:now,providerAcceptanceState:'not_started',updatedAt:now},
        $unset:{failureReason:'',providerMessageId:'',providerCallbackAt:'',providerCallbackState:'',providerCallbackAuthenticated:'',
          providerCallbackKeyId:'',providerDeliveredAt:'',providerReadAt:'',deliveryState:'',failedAt:'',claimToken:'',claimedAt:'',claimExpiresAt:''},
      });
      const result = await this.exec(session ? update.session(session) : update);
      return result && 'matchedCount' in result ? result.matchedCount : undefined;
    }, retained.sourceId);
    if (matchedCount !== 1) {
      throw new ConflictException(
        'delivery state changed; refresh before retrying',
      );
    }
    this.requestDrain();
    const result = { ...snapshot };
    for (const field of [
      'failureReason',
      'providerMessageId',
      'providerCallbackAt',
      'providerCallbackState',
      'providerCallbackAuthenticated',
      'providerCallbackKeyId',
      'providerDeliveredAt',
      'providerReadAt',
      'deliveryState',
      'failedAt',
      'claimToken',
      'claimedAt',
      'claimExpiresAt',
    ]) {
      delete result[field];
    }
    return {
      ...result,
      status: 'queued' as DeliveryJobStatus,
      retryAfter: now,
      providerAcceptanceState: 'not_started',
      updatedAt: now,
    };
  }

  async recordAuthenticatedProviderCallback(
    input: AuthenticatedProviderDeliveryCallbackInput,
  ) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const providerMessageId = this.requireNonEmpty(
      input.providerMessageId,
      'providerMessageId',
    );
    const callbackKeyId = this.requireNonEmpty(
      input.callbackKeyId,
      'callbackKeyId',
    );
    if (
      !(input.occurredAt instanceof Date) ||
      !Number.isFinite(input.occurredAt.getTime())
    ) {
      throw new BadRequestException('occurredAt must be a valid timestamp');
    }
    const set: Record<string, unknown> = {
      deliveryState: input.state,
      providerCallbackState: input.state,
      providerCallbackAt: input.occurredAt,
      providerCallbackAuthenticated: true,
      providerCallbackKeyId: callbackKeyId,
      lastProviderStatus: input.state,
      updatedAt: input.occurredAt,
    };
    if (input.state === 'delivered') set.providerDeliveredAt = input.occurredAt;
    if (input.state === 'read') {
      set.providerReadAt = input.occurredAt;
      set.providerDeliveredAt = input.occurredAt;
    }
    const freshnessFilter =
      input.state === 'read'
        ? {
            $and: [
              {
                $or: [
                  { providerReadAt: { $exists: false } },
                  { providerReadAt: { $lt: input.occurredAt } },
                ],
              },
              {
                $or: [
                  { providerDeliveredAt: { $exists: false } },
                  { providerDeliveredAt: { $lte: input.occurredAt } },
                ],
              },
            ],
          }
        : {
            $or: [
              { providerDeliveredAt: { $exists: false } },
              { providerDeliveredAt: { $lt: input.occurredAt } },
            ],
          };
    const updated = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          tenantId,
          providerMessageId,
          dryRun: { $ne: true },
          status: 'sent',
          ...(input.state === 'delivered'
            ? { providerCallbackState: { $ne: 'read' } }
            : {}),
          $and: [
            freshnessFilter,
            {
              $or: [
                { providerCallbackAt: { $exists: false } },
                { providerCallbackAt: { $lte: input.occurredAt } },
              ],
            },
          ],
        },
        { $set: set },
        { new: true },
      ),
    );
    if (!updated) {
      const currentCallback = await this.exec(
        this.jobModel.findOne({
          tenantId,
          providerMessageId,
          dryRun: { $ne: true },
          status: 'sent',
          providerCallbackAuthenticated: true,
        }),
      );
      if (currentCallback) {
        return this.toDeliveryProof(this.toPlain(currentCallback));
      }
      throw new NotFoundException(
        'delivery job not found for tenant and provider message',
      );
    }
    const retained = this.toPlain(updated);
    if ((retained as DeliveryJobRecord & {i4Execution?: unknown}).i4Execution !== undefined && this.i4ProviderExecutionOwner) {
      try { await this.i4ProviderExecutionOwner.reconcile(retained); } catch { /* Retained owner callback truth is unchanged; execution recovery keeps the unresolved lease. */ }
    }
    return this.toDeliveryProof(retained);
  }

  async recordMetaProviderCallbacks(inputs: MetaDeliveryStatus[]) {
    if (inputs.length < 2) {
      for (const input of inputs) await this.recordMetaProviderCallback(input);
      return;
    }
    let session: ClientSession | undefined;
    try {
      session = await this.jobModel.db.startSession();
      await session.withTransaction(async () => {
        for (const input of inputs)
          await this.recordMetaProviderCallback(input, session);
      });
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException(
        'Meta delivery callback transaction is unavailable; retry callback',
      );
    } finally {
      await session?.endSession();
    }
  }

  async recordMetaProviderCallback(input: MetaDeliveryStatus, session?: ClientSession) {
    const rank = { accepted: 0, failed: 1, delivered: 2, read: 3 };
    const lookup = {
      provider: 'meta',
      channel: 'whatsapp',
      providerMessageId: input.providerMessageId,
      recipientHash: hashDeliveryRecipient(input.recipientId),
      dryRun: { $ne: true },
    };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const query = this.jobModel.find(lookup);
      if (session) query.session(session);
      const rows = await this.exec(query);
      // A callback can race the sender's acceptance write. A 503 makes Meta retry;
      // acknowledging an unmatched status would silently lose recipient delivery proof.
      // ponytail: relies on Meta's retry retention; add a durable callback inbox for longer outages.
      if (!Array.isArray(rows) || rows.length !== 1)
        throw new ServiceUnavailableException(
          'Meta delivery association is not ready',
        );
      const job = this.toPlain(rows[0]);
      const previousState = job.providerCallbackState;
      const previousAt =
        job.providerCallbackAt ?? job.providerReadAt ?? job.providerDeliveredAt;
      if (
        previousAt &&
        (input.occurredAt < previousAt ||
          (input.occurredAt.getTime() === previousAt.getTime() &&
            rank[input.state] <= rank[previousState ?? 'accepted']))
      )
        return { applied: false };
      if (previousState && rank[input.state] < rank[previousState])
        return { applied: false };
      if (!['sent', 'failed'].includes(job.status))
        throw new ServiceUnavailableException(
          'Meta delivery acceptance is not ready',
        );
      const set: Record<string, unknown> = {
        providerCallbackAuthenticated: true,
        providerCallbackKeyId: 'meta-app-secret',
        providerCallbackAt: input.occurredAt,
        providerCallbackState: input.state,
        deliveryState: input.state,
        lastProviderStatus: input.state,
        updatedAt: new Date(),
        status: input.state === 'failed' ? 'failed' : 'sent',
      };
      if (input.state === 'failed') {
        set.failedAt = input.occurredAt;
        set.failureReason =
          input.errorCode === undefined
            ? 'Meta reported delivery failure'
            : `Meta delivery failed (code ${input.errorCode})`;
      }
      if (input.state === 'delivered')
        set.providerDeliveredAt = job.providerDeliveredAt ?? input.occurredAt;
      if (input.state === 'read') {
        set.providerDeliveredAt = job.providerDeliveredAt ?? input.occurredAt;
        set.providerReadAt = input.occurredAt;
      }
      const updated = await this.exec(
        this.jobModel.findOneAndUpdate(
          {
            ...lookup,
            _id: job._id,
            tenantId: job.tenantId,
            status: job.status,
            providerCallbackAt: job.providerCallbackAt ?? { $exists: false },
            providerCallbackState: previousState ?? { $exists: false },
          },
          {
            $set: set,
            ...(input.state === 'delivered' || input.state === 'read'
              ? { $unset: { payload: '', failureReason: '', failedAt: '' } }
              : {}),
          },
          { new: true, ...(session ? { session } : {}) },
        ),
      );
      if (updated) return { applied: true };
    }
    throw new ServiceUnavailableException(
      'Meta delivery status changed concurrently; retry callback',
    );
  }

  async processDueJobs(now = new Date()) {
    if (this.draining) return { processed: 0 };
    this.draining = true;
    let processed = 0;
    try {
      for (const registration of this.adapters.values()) {
        await this.recoverStaleClaims(registration, now);
        while (processed < this.workerBatchSize) {
          const job = await this.claimDueJob(registration, now);
          if (!job) break;
          const binding = job.payload?.notificationDecision;
          const configured = !!binding && typeof binding === 'object' && !Array.isArray(binding) &&
            Object.prototype.hasOwnProperty.call(binding, 'policyExecutionVersion');
          const marked = (job as DeliveryJobRecord & { i4Execution?: unknown }).i4Execution !== undefined;
          if (configured || marked) {
            if (!configured || ![1, 2].includes((binding as { policyExecutionVersion?: number }).policyExecutionVersion ?? 0) || !this.i4ProviderExecutionOwner) {
              if (!marked) await this.releaseClaimBeforeSend(job, now, 'notification_provider_execution_owner_unavailable');
            } else {
              // The owner invokes this exact callback once, outside Mongo, and keeps its native evidence lease through owner persistence.
              const outcome = await this.i4ProviderExecutionOwner.execute(job, () => this.sendClaimedJob(job, registration, now));
              if (outcome === 'held') await this.releaseClaimBeforeSend(job, now, 'notification_provider_execution_held');
            }
          } else await this.sendClaimedJob(job, registration, now);
          processed += 1;
        }
        if (processed >= this.workerBatchSize) break;
      }
      return { processed };
    } finally {
      this.draining = false;
      if (this.drainRequested) {
        this.drainRequested = false;
        this.requestDrain();
      }
    }
  }

  async readRuntimeMetrics(now = new Date()) {
    const counts = await Promise.all(
      DELIVERY_JOB_STATUSES.map(
        async (status) =>
          [
            status,
            await this.exec(this.jobModel.countDocuments({ status })),
          ] as const,
      ),
    );
    const due = await this.exec(
      this.jobModel.countDocuments({
        status: { $in: ['queued', 'retry_scheduled'] },
        retryAfter: { $lte: now },
      }),
    );
    const indeterminate = await this.exec(
      this.jobModel.countDocuments({
        providerAcceptanceState: 'indeterminate',
      }),
    );
    return {
      statusCounts: Object.fromEntries(counts) as Record<
        DeliveryJobStatus,
        number
      >,
      due,
      indeterminate,
    };
  }

  private requestDrain() {
    if (this.drainRequested) return;
    this.drainRequested = true;
    setImmediate(() => {
      // The active drain's finally reschedules this pending demand.
      if (this.draining) return;
      this.drainRequested = false;
      void this.processDueJobs().catch((error) => {
        this.logger.error(
          `Delivery worker drain failed: ${deliveryFailureReason(error)}`,
        );
      });
    }).unref?.();
  }

  private async enqueue(
    input: EnqueueDeliveryJobInput,
    now: Date,
    i4Reference?: I4DeliveryReference,
    session?: ClientSession,
  ): Promise<{ inserted: boolean; record: DeliveryJobRecord }> {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const sourceId = this.requireNonEmpty(input.sourceId, 'sourceId');
    const suppliedRecipient = this.requireNonEmpty(input.recipient, 'recipient');
    const recipient =
      input.channel === 'whatsapp'
        ? suppliedRecipient.replace(/^whatsapp:/i, '').replace(/^\+/, '')
        : suppliedRecipient;
    if (input.channel === 'whatsapp' && !/^[1-9]\d{6,14}$/.test(recipient)) {
      throw new BadRequestException('WhatsApp recipient invalid');
    }
    this.requireNonEmpty(input.idempotencyKey, 'idempotencyKey');
    const recipientHash = hashDeliveryRecipient(recipient);
    // Match retained legacy hashes without rewriting their provider, key or payload.
    const recipientHashes =
      input.channel === 'whatsapp'
        ? [recipient, `+${recipient}`, `whatsapp:+${recipient}`, `whatsapp:${recipient}`]
            .map(hashDeliveryRecipient)
        : [recipientHash];
    const idempotencyKey = this.storageIdempotencyKey({
      tenantId,
      sourceDomain: input.sourceDomain,
      sourceId,
      channel: input.channel,
      recipientHash,
    });
    const lookup=this.jobModel.findOne({
      tenantId,sourceDomain:input.sourceDomain,sourceId,channel:input.channel,
      recipientHash:input.channel==='whatsapp'?{$in:recipientHashes}:recipientHash,
    });
    const existing=await this.exec(session?lookup.session(session):lookup);
    if (existing) {
      const record=this.toPlain(existing);
      if(i4Reference&&(!record.i4Reference||ruleEpisodeHash(record.i4Reference)!==ruleEpisodeHash(i4Reference)||record.provider!==input.provider||
        ruleEpisodeHash(record.payload)!==ruleEpisodeHash(input.payload)))throw new ConflictException('Notification intent identity conflict');
      return { inserted: false, record };
    }
    const row = {
      tenantId,
      sourceDomain: input.sourceDomain,
      sourceId,
      recipientHash,
      recipientMasked: maskDeliveryRecipient(recipient),
      recipientResolvedAt: now,
      recipientLabel:
        sanitizeDeliveryProofText(input.recipientLabel).slice(0, 120) ||
        (input.channel === 'whatsapp'
          ? 'WhatsApp recipient'
          : 'Email recipient'),
      channel: input.channel,
      provider: input.provider,
      idempotencyKey,
      providerRequestKey: this.providerRequestKey(idempotencyKey),
      providerAcceptanceState: 'not_started',
      ...(i4Reference ? {i4Reference} : {}),
      dryRun: false,
      payload:
        input.payload && typeof input.payload === 'object' ? input.payload : {},
      payloadSummary: summarizeDeliveryPayload(input.payload),
      status: 'queued' as DeliveryJobStatus,
      attemptCount: 0,
      maxAttempts: Math.max(1, input.maxAttempts ?? 5),
      retryAfter: now,
      expiresAt: deliveryExpiresAt(now),
      createdAt: now,
      updatedAt: now,
    };

    try {
      const created = session ? (await this.jobModel.create([row],{session}))[0] : await this.jobModel.create(row);
      return { inserted: true, record: this.toPlain(created) };
    } catch (error) {
      // A duplicate aborts a Mongo transaction; only the outer owner may retry/reconcile it.
      if (session || !this.isDuplicateKeyError(error)) throw error;
      const duplicate = await this.exec(
        this.jobModel.findOne({ tenantId, idempotencyKey }),
      );
      if (!duplicate) throw error;
      const retained=this.toPlain(duplicate);
      if(i4Reference&&(!retained.i4Reference||ruleEpisodeHash(retained.i4Reference)!==ruleEpisodeHash(i4Reference)||retained.provider!==input.provider||
        ruleEpisodeHash(retained.payload)!==ruleEpisodeHash(input.payload)))throw new ConflictException('Notification intent identity conflict');
      return { inserted: false, record: this.toPlain(duplicate) };
    }
  }

  private async claimDueJob(
    registration: RegisteredAdapter,
    now: Date,
  ): Promise<DeliveryJobRecord | undefined> {
    const claimToken = `${this.workerId}:${randomUUID()}`;
    const claimed = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          channel: registration.adapter.channel,
          provider: registration.adapter.provider,
          status: { $in: ['queued', 'retry_scheduled'] },
          $and: [
            {$or: [{'payload.notificationDecision.policyExecutionVersion': {$nin: [1, 2]}}, {providerAcceptanceState: {$ne: 'indeterminate'}}]},
            {$or: [{i4Execution: {$exists: false}}, {'i4Execution.state': 'returned', 'i4Execution.outcome': {$in: ['rejected', 'not_invoked']}}]},
          ],
          retryAfter: { $lte: now },
          payload: { $exists: true },
        },
        {
          $set: {
            status: 'sending',
            claimToken,
            claimedAt: now,
            claimExpiresAt: new Date(now.getTime() + this.workerLeaseMs),
            providerAcceptanceState: 'pending',
            updatedAt: now,
          },
          $inc: { attemptCount: 1 },
        },
        { sort: { retryAfter: 1, createdAt: 1 }, new: true },
      ),
    );
    return claimed ? this.toPlain(claimed) : undefined;
  }

  private async sendClaimedJob(
    job: DeliveryJobRecord,
    registration: RegisteredAdapter,
    now: Date,
  ) {
    const tenantId = this.requireNonEmpty(job.tenantId, 'tenantId');
    const jobId = String(job._id);
    const claimToken = this.requireNonEmpty(job.claimToken, 'claimToken');
    const attemptNumber = Number(job.attemptCount ?? 1);
    const providerRequestKey =
      job.providerRequestKey ?? this.providerRequestKey(job.idempotencyKey);
    // Untagged legacy jobs retain their original behavior. Tagged I4 jobs fail closed
    // on each attempt, including retries, when current recipient scope is unavailable.
    if (job.i4Reference !== undefined) {
      let eligibility:'eligible'|'denied'|'unavailable'='unavailable';
      try{if(this.i4AttemptGuard)eligibility=await this.i4AttemptGuard(job);}catch{eligibility='unavailable';}
      if(eligibility==='denied'){
        await this.exec(this.jobModel.updateOne({_id:job._id,claimToken:job.claimToken,status:'sending'},
          {$set:{status:'retry_dead',providerAcceptanceState:'not_started',failureReason:'notification_current_authority_denied',updatedAt:now},
            $inc:{attemptCount:-1},$unset:{claimToken:'',claimedAt:'',claimExpiresAt:''}}));return;
      }
      if(eligibility!=='eligible'){await this.releaseClaimBeforeSend(job,now,'notification_current_authority_unavailable');return;}
    }
    const attempt = {
      ...buildDeliveryAttemptRecord({
        // Meta is registered only for the alerts service; the shared serializer copies this string unchanged.
        job: { ...job, provider: job.provider as DeliveryProvider },
        attemptNumber,
        status: 'sending',
        expiresAt: deliveryExpiresAt(now),
        now,
      }),
      deliveryJobId: jobId,
      attemptNumber,
      providerAcceptanceState: 'pending',
      providerRequestKey,
      claimToken,
    };

    try {
      if(job.sourceDomain==='alerts'&&job.i4Reference===undefined){
        const admitted=await this.withLegacyGate(tenantId,'attempt',async(session,allowed)=>{
          if(!allowed)return false;
          if(session)await this.attemptModel.create([attempt],{session});else await this.attemptModel.create(attempt);
          return true;
        }, job.sourceId);
        if(!admitted){await this.releaseClaimBeforeSend(job,now,'legacy_cutover_attempt_held');return;}
      }else await this.attemptModel.create(attempt);
    } catch (error) {
      await this.releaseClaimBeforeSend(job, now);
      throw error;
    }

    let providerMessageId: string | undefined;
    try {
      const policyBinding = job.payload?.notificationDecision;
      if ((!!policyBinding && typeof policyBinding === 'object' && !Array.isArray(policyBinding) &&
          [1, 2].includes((policyBinding as {policyExecutionVersion?: number}).policyExecutionVersion ?? 0)) ||
          (job as DeliveryJobRecord & {i4Execution?: unknown}).i4Execution !== undefined) {
        if (!this.i4ProviderExecutionOwner) throw new DeliveryProviderError('Configured provider execution unavailable', {retryable: true});
        this.i4ProviderExecutionOwner.beforeProviderCall(job);
      }
      const result =
        registration.supportsProviderIdempotency &&
        registration.adapter.sendWithIdempotencyKey
          ? await registration.adapter.sendWithIdempotencyKey(
              job.payload ?? {},
              providerRequestKey,
            )
          : await registration.adapter.send(job.payload ?? {});
      const ownerResult = result as typeof result & {
        submission?: 'provider_accepted' | 'simulated';
      };
      if (ownerResult.submission === 'simulated') {
        await this.recordSimulatedDelivery(job, attemptNumber, claimToken, now);
        return;
      }
      providerMessageId = result.providerMessageId;
    } catch (error) {
      await this.recordProviderFailure(
        job,
        attemptNumber,
        claimToken,
        error,
        now,
        registration.supportsProviderIdempotency,
      );
      return;
    }

    try {
      await this.exec(
        this.attemptModel.updateOne(
          { deliveryJobId: jobId, attemptNumber, claimToken },
          {
            $set: {
              status: 'sent',
              providerMessageId,
              lastProviderStatus: 'accepted',
              providerAcceptanceState: 'accepted',
              deliveryState: 'accepted',
              dryRun: false,
              updatedAt: now,
            },
            $unset: { retryAfter: '', failureReason: '' },
          },
        ),
      );
      await this.exec(
        this.jobModel.updateOne(
          { _id: job._id, tenantId, claimToken, status: 'sending' },
          {
            $set: {
              providerMessageId,
              status: 'sent',
              acceptedAt: now,
              lastAttemptAt: now,
              lastProviderStatus: 'accepted',
              providerAcceptanceState: 'accepted',
              deliveryState: 'accepted',
              payloadSummary: summarizeDeliveryPayload(job.payload),
              updatedAt: now,
            },
            $unset: {
              failureReason: '',
              retryAfter: '',
              ...(job.provider === 'meta' ? {} : { payload: '' }),
              claimToken: '',
              claimedAt: '',
              claimExpiresAt: '',
            },
          },
        ),
      );
    } catch (error) {
      this.logger.error(
        `Provider accepted delivery but acceptance persistence failed; job remains leased for indeterminate recovery: ${deliveryFailureReason(error)}`,
      );
    }
  }

  private async recordSimulatedDelivery(
    job: DeliveryJobRecord,
    attemptNumber: number,
    claimToken: string,
    now: Date,
  ) {
    await this.exec(
      this.attemptModel.updateOne(
        { deliveryJobId: String(job._id), attemptNumber, claimToken },
        {
          $set: {
            status: 'sent',
            providerAcceptanceState: 'not_started',
            updatedAt: now,
          },
        },
      ),
    );
    await this.exec(
      this.jobModel.updateOne(
        { _id: job._id, tenantId: job.tenantId, claimToken, status: 'sending' },
        {
          $set: {
            status: 'sent',
            deliveryState: 'test_mode',
            dryRun: true,
            providerAcceptanceState: 'not_started',
            lastAttemptAt: now,
            payloadSummary: summarizeDeliveryPayload(job.payload),
            updatedAt: now,
          },
          $unset: {
            providerMessageId: '',
            acceptedAt: '',
            failureReason: '',
            retryAfter: '',
            payload: '',
            claimToken: '',
            claimedAt: '',
            claimExpiresAt: '',
          },
        },
      ),
    );
  }
  private async recordProviderFailure(
    job: DeliveryJobRecord,
    attemptNumber: number,
    claimToken: string,
    error: unknown,
    now: Date,
    supportsProviderIdempotency: boolean,
  ) {
    const failureReason = deliveryFailureReason(error);
    const lastProviderStatus = classifyDeliveryProviderStatus(error);
    const indeterminate = error instanceof DeliveryProviderError && error.acceptanceIndeterminate;
    const acceptance = indeterminate ? 'indeterminate' : 'rejected';
    const retryable = isRetryableDeliveryError(error) && (!indeterminate || supportsProviderIdempotency);
    const maxAttempts = Number(job.maxAttempts ?? 5);
    const status: DeliveryJobStatus =
      retryable && attemptNumber < maxAttempts
        ? 'retry_scheduled'
        : 'retry_dead';
    const retryAfter =
      status === 'retry_scheduled'
        ? deliveryRetryAfter(attemptNumber, now)
        : undefined;
    const terminal = status === 'retry_dead';

    await this.exec(
      this.attemptModel.updateOne(
        { deliveryJobId: String(job._id), attemptNumber, claimToken },
        {
          $set: {
            status: 'failed',
            retryAfter,
            failureReason,
            lastProviderStatus,
            providerAcceptanceState: acceptance,
            updatedAt: now,
          },
        },
      ),
    );
    await this.exec(
      this.jobModel.updateOne(
        {
          _id: job._id,
          tenantId: job.tenantId,
          claimToken,
          status: 'sending',
        },
        {
          $set: {
            status,
            failureReason,
            retryAfter,
            lastAttemptAt: now,
            lastProviderStatus,
            providerAcceptanceState: acceptance,
            ...(terminal
              ? {
                  failedAt: now,
                  payloadSummary: summarizeDeliveryPayload(job.payload),
                }
              : {}),
            updatedAt: now,
          },
          $unset: {
            providerMessageId: '',
            claimToken: '',
            claimedAt: '',
            claimExpiresAt: '',
            ...(terminal ? { payload: '' } : {}),
          },
        },
      ),
    );
  }

  private async releaseClaimBeforeSend(job: DeliveryJobRecord, now: Date, reason?:string) {
    await this.exec(
      this.jobModel.updateOne(
        { _id: job._id, claimToken: job.claimToken, status: 'sending' },
        {
          $set: {
            status: 'retry_scheduled',
            retryAfter: deliveryRetryAfter(Number(job.attemptCount ?? 1), now),
            providerAcceptanceState: 'not_started',
            updatedAt: now,
            ...(reason?{failureReason:reason}:{}),
          },
          $inc: { attemptCount: -1 },
          $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
        },
      ),
    );
  }

  private async recoverStaleClaims(registration: RegisteredAdapter, now: Date) {
    for (let recovered = 0; recovered < this.workerBatchSize; recovered += 1) {
      const terminal = !registration.supportsProviderIdempotency;
      const stale = await this.exec(
        this.jobModel.findOneAndUpdate(
          {
            channel: registration.adapter.channel,
            provider: registration.adapter.provider,
            status: 'sending',
            // Every marked state belongs to the execution owner; expiry cannot prove no provider effect.
            i4Execution: { $exists: false },
            claimExpiresAt: { $lte: now },
          },
          {
            $set: terminal
              ? {
                  status: 'retry_dead',
                  failedAt: now,
                  lastAttemptAt: now,
                  lastProviderStatus: 'indeterminate',
                  providerAcceptanceState: 'indeterminate',
                  failureReason: INDETERMINATE_FAILURE,
                  updatedAt: now,
                }
              : {
                  status: 'retry_scheduled',
                  retryAfter: now,
                  providerAcceptanceState: 'not_started',
                  failureReason:
                    'Worker lease expired; retrying with provider idempotency key',
                  updatedAt: now,
                },
            $unset: {
              claimToken: '',
              claimedAt: '',
              claimExpiresAt: '',
              ...(terminal ? { payload: '' } : {}),
            },
          },
          { sort: { claimExpiresAt: 1 }, new: false },
        ),
      );
      if (!stale) break;
      const record = this.toPlain(stale);
      await this.exec(
        this.attemptModel.updateOne(
          {
            deliveryJobId: String(record._id),
            attemptNumber: record.attemptCount,
            claimToken: record.claimToken,
            status: 'sending',
          },
          {
            $set: {
              status: 'failed',
              failureReason: terminal
                ? INDETERMINATE_FAILURE
                : 'Worker lease expired; safe provider-idempotent retry queued',
              lastProviderStatus: terminal ? 'indeterminate' : 'timeout',
              providerAcceptanceState: terminal ? 'indeterminate' : 'rejected',
              updatedAt: now,
            },
          },
        ),
      );
    }
  }

  private adapterKey(
    channel: DeliveryChannel,
    provider: AlertDeliveryProvider,
  ) {
    return `${channel}:${provider}`;
  }

  private storageIdempotencyKey(input: {
    tenantId: string;
    sourceDomain: DeliverySourceDomain;
    sourceId: string;
    channel: DeliveryChannel;
    recipientHash: string;
  }) {
    return deliveryStorageIdempotencyKey(input);
  }

  private providerRequestKey(idempotencyKey: string) {
    return `veyviz-${createHash('sha256')
      .update(idempotencyKey)
      .digest('hex')}`;
  }

  private requireNonEmpty(value: string | undefined, field: string) {
    const normalized = value?.trim();
    if (!normalized) throw new BadRequestException(`${field} is required`);
    return normalized;
  }

  private positiveEnv(name: string, fallback: number) {
    const parsed = Number(process.env[name] ?? fallback);
    return Number.isFinite(parsed) && parsed > 0
      ? Math.floor(parsed)
      : fallback;
  }

  private isDuplicateKeyError(error: unknown) {
    return Boolean(
      error &&
        typeof error === 'object' &&
        (error as { code?: number }).code === 11000,
    );
  }

  private emptyDeliveryStateCounts(): Record<CustomerDeliveryState, number> {
    return {
      test_only: 0,
      queued: 0,
      sending: 0,
      submitted: 0,
      delivered: 0,
      read: 0,
      retrying: 0,
      failed: 0,
      unknown: 0,
    };
  }

  private toPlain(record: unknown): DeliveryJobRecord {
    if (
      record &&
      typeof record === 'object' &&
      typeof (record as { toObject?: unknown }).toObject === 'function'
    ) {
      return (record as { toObject: () => DeliveryJobRecord }).toObject();
    }
    return record as DeliveryJobRecord;
  }

  private toDeliveryProof(record: DeliveryJobRecord) {
    return {
      id: String(record._id ?? ''),
      deliveryId: String(record._id ?? ''),
      tenantId: record.tenantId,
      sourceDomain: record.sourceDomain,
      sourceId: record.sourceId,
      recipientHash: record.recipientHash,
      recipientMasked: record.recipientMasked,
      recipient: {
        recipientId: record.recipientHash,
        channel: record.channel,
        label:
          record.recipientLabel ||
          (record.channel === 'whatsapp'
            ? 'WhatsApp recipient'
            : 'Email recipient'),
        maskedDestination: record.recipientMasked,
        resolvedAt: (
          record.recipientResolvedAt ?? record.createdAt
        )?.toISOString?.(),
      },
      channel: record.channel,
      provider: record.provider,
      status: record.status,
      providerMessageId: record.providerMessageId,
      providerAcceptanceState: record.providerAcceptanceState,
      contractVersion: 'delivery.v2',
      state: toCustomerDeliveryState(record),
      dryRun: Boolean(record.dryRun),
      submittedAt: record.acceptedAt,
      deliveredAt: record.providerDeliveredAt,
      readAt: record.providerReadAt,
      callbackEvidence: record.providerCallbackAuthenticated
        ? {
            state: record.providerCallbackState,
            eventId: `provider-callback:${record.providerMessageId}:${record.providerCallbackState}`,
            tenantId: record.tenantId,
            deliveryId: String(record._id ?? ''),
            occurredAt: (
              record.providerCallbackAt ??
              record.providerReadAt ??
              record.providerDeliveredAt
            )?.toISOString?.(),
            dryRun: false,
            providerMessageId: record.providerMessageId,
            authenticatedCallback: true,
            callbackKeyId: record.providerCallbackKeyId,
          }
        : undefined,
      attemptCount: record.attemptCount,
      maxAttempts: record.maxAttempts,
      retryAfter: record.retryAfter,
      failureReason: record.failureReason
        ? sanitizeDeliveryProofText(record.failureReason)
        : undefined,
      lastAttemptAt: record.lastAttemptAt,
      acceptedAt: record.acceptedAt,
      failedAt: record.failedAt,
      lastProviderStatus: record.lastProviderStatus,
      payloadSummary: record.payloadSummary,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      expiresAt: record.expiresAt,
    };
  }

  private async exec<T>(query: Promise<T> | { exec: () => Promise<T> }) {
    if (query && typeof (query as { exec?: unknown }).exec === 'function') {
      return (query as { exec: () => Promise<T> }).exec();
    }
    return query;
  }
}
