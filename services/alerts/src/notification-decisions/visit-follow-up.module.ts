import {DynamicModule, Module, type ModuleMetadata} from '@nestjs/common';
import {getConnectionToken} from '@nestjs/mongoose';
import type {Connection} from 'mongoose';
import {AppService} from '../app.service';
import {ResponsePolicySourceOwner} from '../response-policy/response-policy-source.owner';
import {AlertsOutboxStore} from '../workflow/alerts-outbox.store';
import {NotificationRuntime} from './notification-runtime';
import {PreparedPolicyOperation} from './prepared-policy-operation';
import {VisitFollowUpBindingController} from './visit-follow-up-binding.controller';
import {VisitFollowUpBindingOwner} from './visit-follow-up-binding.owner';
import {VisitFollowUpCreateOwner} from './visit-follow-up-create.owner';
import {VisitFollowUpReceiptReader} from './visit-follow-up-receipt.reader';
import {VisitHistoricalOwner} from './visit-historical.owner';
import {VisitHistoricalAuthority} from './visit-historical-authority';
import {VisitSourceEvaluation} from './visit-source-evaluation';
import {VisitFollowUpRegistrationDispatcher} from './visit-follow-up-registration.dispatcher';
import {VisitFollowUpEvaluationDispatcher} from './visit-follow-up-evaluation.dispatcher';
import {VisitRuntimeInstaller} from './visit-runtime-installer';
import {isVisitRuntimeCapability} from './visit-runtime-capability';


@Module({})
export class VisitFollowUpModule {
  static register(imports: NonNullable<ModuleMetadata['imports']>): DynamicModule {
    return {
      module: VisitFollowUpModule,
      imports,
      controllers: [VisitFollowUpBindingController],
      providers: [
        {provide:VisitFollowUpBindingOwner,inject:[getConnectionToken(),ResponsePolicySourceOwner,NotificationRuntime],
          useFactory:(connection:Connection,sources:ResponsePolicySourceOwner,runtime:NotificationRuntime)=>new VisitFollowUpBindingOwner(connection,sources,()=>runtime.visitSourceCapability())},
        {provide:VisitFollowUpReceiptReader,inject:[getConnectionToken(),NotificationRuntime],
          useFactory:(connection:Connection,runtime:NotificationRuntime)=>new VisitFollowUpReceiptReader(connection,runtime.timerOwners().source)},
        {provide:VisitFollowUpCreateOwner,inject:[getConnectionToken(),AppService,VisitFollowUpBindingOwner,NotificationRuntime],
          useFactory:(connection:Connection,app:AppService,bindings:VisitFollowUpBindingOwner,runtime:NotificationRuntime)=>new VisitFollowUpCreateOwner(connection,app,bindings,runtime.timerOwners().source)},
        {provide:VisitHistoricalOwner,inject:[getConnectionToken(),VisitFollowUpReceiptReader,VisitFollowUpBindingOwner],
          useFactory:(connection:Connection,reader:VisitFollowUpReceiptReader,bindings:VisitFollowUpBindingOwner)=>new VisitHistoricalOwner(connection,reader,bindings)},
        {provide:VisitHistoricalAuthority,inject:[getConnectionToken(),VisitFollowUpReceiptReader,VisitFollowUpBindingOwner],
          useFactory:(connection:Connection,reader:VisitFollowUpReceiptReader,bindings:VisitFollowUpBindingOwner)=>new VisitHistoricalAuthority(connection,reader,bindings)},
        {provide:VisitRuntimeInstaller,inject:[NotificationRuntime,PreparedPolicyOperation,VisitHistoricalAuthority,ResponsePolicySourceOwner],
          useFactory:(runtime:NotificationRuntime,operations:PreparedPolicyOperation,authority:VisitHistoricalAuthority,sources:ResponsePolicySourceOwner)=>new VisitRuntimeInstaller(runtime,operations,authority,sources)},
        {provide:VisitFollowUpRegistrationDispatcher,inject:[AlertsOutboxStore,VisitHistoricalOwner,VisitRuntimeInstaller],
          useFactory:(outbox:AlertsOutboxStore,owner:VisitHistoricalOwner,installer:VisitRuntimeInstaller)=>new VisitFollowUpRegistrationDispatcher(outbox,{register:async input=>isVisitRuntimeCapability(installer.current()) && installer.current()?.supportsVisitSource() ? owner.register(input) : null})},
        {provide:VisitFollowUpEvaluationDispatcher,inject:[getConnectionToken(),AlertsOutboxStore,NotificationRuntime,PreparedPolicyOperation,VisitHistoricalAuthority,VisitRuntimeInstaller],
          useFactory:(connection:Connection,outbox:AlertsOutboxStore,runtime:NotificationRuntime,operations:PreparedPolicyOperation,visit:VisitHistoricalAuthority,installer:VisitRuntimeInstaller)=>new VisitFollowUpEvaluationDispatcher(outbox,{execute:async (tenantId,policyId,key)=>{
            const capability=installer.current(),native=runtime.nativeTimerEvidenceOwner(),owners=runtime.visitHistoricalOwners();
            if(!isVisitRuntimeCapability(capability)||!capability.supportsVisitSource()||!native)return {status:'held'};
            return new VisitSourceEvaluation(connection,native,operations,visit,owners.health,owners.ledger).execute(tenantId,policyId,key);
          }})},
      ],
      exports:[VisitHistoricalAuthority],
    };
  }
}
