import {Injectable, type OnModuleInit} from '@nestjs/common';
import {NotificationRuntime} from './notification-runtime';
import {ResponsePolicySourceOwner} from '../response-policy/response-policy-source.owner';
import {PreparedPolicyOperation} from './prepared-policy-operation';
import {VisitHistoricalAuthority} from './visit-historical-authority';
import {isVisitRuntimeCapability, type VisitRuntimeCapability} from './visit-runtime-capability';

@Injectable()
export class VisitRuntimeInstaller implements OnModuleInit {
  private capability?:VisitRuntimeCapability;
  constructor(private readonly runtime:NotificationRuntime,private readonly operations:PreparedPolicyOperation,private readonly authority:VisitHistoricalAuthority,private readonly sources:ResponsePolicySourceOwner) {}
  onModuleInit():void {
    this.sources.bindVisitRuntime(this.runtime);
    const capability=this.runtime.installVisitSourceOwner(this.authority,this.operations);
    if(isVisitRuntimeCapability(capability))this.capability=capability;
  }
  current():VisitRuntimeCapability|undefined {return this.capability;}
}
