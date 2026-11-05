import {ALERTS_OUTBOX_MODEL} from '../workflow/alerts-outbox.store';
import {LedgerTaskTransitionIdentitySchema} from '@veyviz/contracts/dist/ledger-task-transition-v1';
import { KernelClockSampleSchema, businessTransitionClockBound } from '@veyviz/shared/dist/domain/kernel-clock-sample';
import { BadRequestException, ConflictException, Inject, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { AppService } from '../app.service';
import { AlertsIncidentJournalService } from './alerts-incident-journal.service';
import { AlertsWorkspaceStore } from './alerts-workspace.store';
import { MongoResponsePolicyStore } from '../response-policy/response-policy.store';
import { policyHash } from '../response-policy/response-policy.contract';

const text = z.string().trim().min(1).max(200);
const evidence = z.string().trim().min(1).max(512);
export const LedgerFactSchema = z.object({ tenantId: text, factId: text, incidentId: text, cameraId: text, registryId: text.optional(),
  opening: z.object({ ruleId: text, episodeId: text, registryId: text, openingAlertId: text, sourceEventId: text }).strict(),
  eventId: text, sourceEventIds: z.array(text).min(1).max(100), taskVersion: z.number().int().nonnegative().safe(), eventType: z.enum(['operations.ledger.task.transition.v1', 'operations.ledger.action.overdue.v1', 'operations.ledger.task.acceptance-overdue.v1']),
  actorId: text, occurredAt: z.number().int().nonnegative().safe(),
  action: z.enum(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen', 'overdue']),
  evidenceRefs: z.object({ snapshotObjectId: evidence.optional(), clipObjectId: evidence.optional(), recordingId: evidence.optional() }).strict(),
  taskTransition: LedgerTaskTransitionIdentitySchema.optional(),
  deadline: z.object({ kind: z.enum(['acceptance', 'attendance']), taskPolicyRevision: text, taskCycleId: text,
    deadlineAt: z.number().int().nonnegative().safe(), clockProof: z.object({ before: KernelClockSampleSchema, after: KernelClockSampleSchema }).strict().optional() }).strict().optional(),
}).strict().refine(f=>!f.taskTransition||f.eventType==='operations.ledger.task.transition.v1'&&f.action!=='overdue')
  .refine(f => f.eventType !== 'operations.ledger.task.acceptance-overdue.v1' ||
  (f.deadline?.kind === 'acceptance' && f.actorId === 'operations-ledger-service' && f.action === 'overdue'))
  .refine(f => !f.deadline?.clockProof || !!businessTransitionClockBound(f.deadline.clockProof.before, f.deadline.clockProof.after, f.occurredAt))
  .refine(f => !f.deadline || f.action === 'overdue' && f.deadline.deadlineAt <= f.occurredAt &&
    (f.deadline.kind === 'acceptance' ? f.eventType === 'operations.ledger.task.acceptance-overdue.v1' : f.eventType === 'operations.ledger.action.overdue.v1'));


@Injectable()
export class AlertsLedgerFactsService {
  constructor(private readonly app: AppService, private readonly journal: AlertsIncidentJournalService,
    private readonly workspace: AlertsWorkspaceStore,
    @Optional() @Inject('I4_TASK_CLOSURE_OWNER') private readonly taskClosure?:{acceptInSession(session:import('mongoose').ClientSession,raw:unknown):Promise<void>}) {}

  authorizeLedgerFact(token: unknown) {
    const path = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
    let expected = '';
    try { if (path) expected = readFileSync(path, 'utf8').trim(); } catch { /* fail closed */ }
    const supplied = typeof token === 'string' ? token.trim() : '';
    const hash = (value: string) => createHash('sha256').update(value).digest();
    if (!expected || !supplied || !timingSafeEqual(hash(expected), hash(supplied)))
      throw new ServiceUnavailableException('LEDGER_FACT_AUTHORITY_UNAVAILABLE');
  }

  async accept(value: unknown) {
    const parsed = LedgerFactSchema.safeParse(value);
    if (!parsed.success) throw new BadRequestException('INVALID_LEDGER_FACT');
    const fact = parsed.data;
    const registryId = fact.registryId ?? fact.cameraId;
    if (registryId !== fact.opening.registryId || !fact.sourceEventIds.includes(fact.opening.sourceEventId))
      throw new ConflictException('LEDGER_FACT_CAMERA_CONFLICT');
    const connection = this.journal.ownerConnection();
    if (!this.app.ruleEpisodeSharesConnection(connection) || !this.journal.sharesConnection(connection) || !this.workspace.sharesConnection(connection))
      throw new Error('alerts_ledger_fact_models_require_same_mongo_connection');
    const digest = createHash('sha256').update(JSON.stringify(fact)).digest('hex');
    return this.workspace.transaction(fact.tenantId, async session => {
        const verified = await this.app.verifiedRuleEpisodeForTriage({ tenantId: fact.tenantId, incidentId: fact.incidentId,
          ruleId: fact.opening.ruleId, episodeId: fact.opening.episodeId, registryId }, session);
        if (verified.openingAlertId !== fact.opening.openingAlertId || verified.sourceEventId !== fact.opening.sourceEventId)
          throw new ConflictException('LEDGER_FACT_OPENING_CONFLICT');
        const result = await this.journal.appendInSession({ tenantId: fact.tenantId,
          sourceEventId: `ledger-fact:${createHash('sha256').update(fact.factId).digest('hex')}`, incidentId: fact.incidentId,
          cameraId: registryId, ...(fact.registryId === undefined ? {} : { ledgerCameraId: fact.cameraId }), siteId: verified.siteId, occurredAt: fact.occurredAt, type: fact.eventType,
          severity: verified.severity, actorId: fact.actorId, action: fact.action, ledgerFactDigest: digest, evidenceRefs: fact.evidenceRefs }, session);
        if (result.event.ledgerFactDigest !== digest || result.event.incidentId !== fact.incidentId || result.event.cameraId !== registryId)
          throw new ConflictException('LEDGER_FACT_JOURNAL_CONFLICT');
        if(fact.taskTransition){
          const store=new MongoResponsePolicyStore(connection),scope=`i3-ledger-deadline:${policyHash(fact.tenantId)}`,key=policyHash(fact.eventId),receiptKey=policyHash(fact.factId);
          await store.inSession(fact.tenantId,scope,session,async tx=>{
            const receipt={version:1,body:fact,bodyHash:policyHash(fact),journalRevision:result.event.revision,openingSeverity:verified.severity};
            await tx.append('i3.ledger-task-transition-receipt',receiptKey,receipt);
            const prior=await tx.get<{version:number;factId:string;bodyHash:string;taskVersion:number}>('i3.ledger-task-transition-head',key);
            if(prior&&prior.taskVersion===fact.taskVersion&&(prior.factId!==fact.factId||prior.bodyHash!==receipt.bodyHash))throw new ConflictException('LEDGER_TASK_TRANSITION_CONFLICT');
            if(!prior||fact.taskVersion>prior.taskVersion)await tx.put('i3.ledger-task-transition-head',key,
              {version:1,factId:fact.factId,bodyHash:receipt.bodyHash,taskVersion:fact.taskVersion});
          });
        }
        if (fact.deadline) {
          const store = new MongoResponsePolicyStore(connection);
          const receiptScope = `i3-ledger-deadline:${policyHash(fact.tenantId)}`;
          await store.inSession(fact.tenantId, receiptScope, session, async tx => {
            await tx.append('i3.ledger-deadline-receipt', policyHash(fact.factId),
              { version: 1, body: fact, bodyHash: policyHash(fact), journalRevision: result.event.revision,
                openingSeverity: verified.severity });
            const key = policyHash(fact.factId), prior = await tx.get<{tenantId?:unknown;factId?:unknown;bodyHash?:unknown}>('i3.ledger-registration', key);
            if (prior) {
              if (prior.tenantId !== fact.tenantId || prior.factId !== fact.factId || prior.bodyHash !== policyHash(fact)) throw new ConflictException('LEDGER_FACT_REGISTRATION_CONFLICT');
            } else await tx.append('i3.ledger-registration', key, {version:1,tenantId:fact.tenantId,factId:fact.factId,
              bodyHash:policyHash(fact),status:'pending',nextAttemptAt:fact.occurredAt});
          });
        }
        if(fact.action==='verify'&&fact.taskTransition){
          const key=`ledger-verify-resolution:${policyHash([fact.tenantId,fact.factId])}`;
          await connection.model(ALERTS_OUTBOX_MODEL).updateOne({tenantId:fact.tenantId,idempotencyKey:key},{$setOnInsert:{tenantId:fact.tenantId,
            eventType:'alerts.response-policy.ledger-verify.v1',aggregateId:fact.incidentId,idempotencyKey:key,payload:{tenantId:fact.tenantId,factId:fact.factId,bodyHash:policyHash(fact)},
            status:'pending',attemptCount:0,nextAttemptAt:new Date()}},{upsert:true,session});
          if(this.taskClosure)try{await this.taskClosure.acceptInSession(session,fact);}
          catch(error){if(!(error instanceof Error)||error.message!=='response_policy_task_assignment_pending')throw error;}
        }
        const revision = result.event.revision;
        return { accepted: true, tenantId: fact.tenantId, factId: fact.factId, incidentId: fact.incidentId, revision };
      });
  }
}
