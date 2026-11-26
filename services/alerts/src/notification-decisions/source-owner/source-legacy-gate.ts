import type {ClientSession,Connection} from 'mongoose';
import {AlertEntity} from '../../models/alert.model';
import {ticketingNotificationHeld} from '../../response-policy/ticketing-notification-isolation';
import {AlertTriageGenerationEntity} from '../../models/alert-triage.model';
import {RESPONSE_POLICY_MODEL} from '../../response-policy/response-policy.store';
import {touchActiveAlertsTenant} from '../alerts-tenant-fence';
import {sourceControlPolicyId,SOURCE_CONTROL_KIND,LEGACY_ADMISSION_KIND,PendingSourceControlSchema} from './notification-source-owner.contract';
/** Installed with the outbox itself, before any adapter starts; unavailable owner fails closed. */
export class SourceLegacyGate{
  constructor(private readonly connection:Connection){}
  async legacyAdmissionInSession(session:ClientSession,tenantId:string,mode:'enqueue'|'attempt'|'retry',eventId?:string){
    await touchActiveAlertsTenant(this.connection,session,tenantId);
    if(eventId&&await ticketingNotificationHeld(this.connection.model<AlertEntity>(AlertEntity.name),tenantId,eventId,session))return false;
    const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).session(session).lean().exec();
    const records=this.connection.model<Record<string,any>>(RESPONSE_POLICY_MODEL),scope={tenantId,policyId:sourceControlPolicyId(tenantId)};
    const row=await records.findOne({...scope,kind:SOURCE_CONTROL_KIND,key:'head'}).session(session).lean().exec();
    if(workspace?.i4EverAdmitted!==true&&!row)return true;
    if(workspace?.i4EverAdmitted!==true||!row)return false;
    const pending=PendingSourceControlSchema.safeParse(row.data);
    if(pending.success){
      if(pending.data.attemptsPaused===true)return false;
      if(mode==='attempt')return true;
      if(mode==='enqueue'&&eventId){
        const admission=await records.findOne({...scope,kind:LEGACY_ADMISSION_KIND,key:eventId,'data.status':'pending'}).session(session).lean().exec() as any;
        return !!admission&&(admission.data?.immutable?.unlinked===true||Number.isSafeInteger(admission.data?.immutable?.revision)&&admission.data.immutable.revision<=pending.data.throughJournalRevision);
      }
      return false;
    }
    return false;
  }
}

