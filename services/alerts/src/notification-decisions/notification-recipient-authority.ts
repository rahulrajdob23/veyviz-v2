import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import { hashDeliveryRecipient } from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { NotificationRoutingService } from '../services/notification-routing.service';

const I4DeliveryReferenceFields = z.object({ version: z.literal(1), decisionKey: z.string().regex(/^[a-f0-9]{64}$/), recipientId: z.string().trim().min(1).max(160),
  principalId: z.string().trim().min(1).max(160), routingRevision: z.number().int().safe().positive(),
  registryIds: z.array(z.string().trim().min(1).max(200)).min(1).max(64) }).strict();
const uniqueCameras=(v:{registryIds:string[]})=>new Set(v.registryIds).size===v.registryIds.length;
export const I4DeliveryReferenceSchema = I4DeliveryReferenceFields.refine(uniqueCameras);
const I4RecipientReadSchema = I4DeliveryReferenceFields.omit({version:true,decisionKey:true}).refine(uniqueCameras);
export type I4DeliveryReference = z.infer<typeof I4DeliveryReferenceSchema>;

@Injectable()
export class NotificationRecipientAuthority implements OnModuleDestroy {
  private client?: ClientProxy;
  constructor(private readonly routing: NotificationRoutingService) {}
  async allows(job:{tenantId:string;channel:string;recipientHash:string;i4Reference?:unknown}):Promise<boolean>{
    return (await this.assess(job))==='eligible';
  }
  /** A transport failure is unavailable, not a fabricated consent or camera denial. */
  async assess(job:{tenantId:string;channel:string;recipientHash:string;i4Reference?:unknown}):Promise<'eligible'|'denied'|'unavailable'>{
    const parsed=I4DeliveryReferenceSchema.safeParse(job.i4Reference);
    if(!parsed.success||!job.tenantId?.trim()||!['email','whatsapp'].includes(job.channel))return 'unavailable';
    const ref=parsed.data;
    return this.assessRecipient({tenantId:job.tenantId,channel:job.channel,recipientHash:job.recipientHash,recipientId:ref.recipientId,principalId:ref.principalId,routingRevision:ref.routingRevision,registryIds:ref.registryIds});
  }
  async assessRecipient(input:{tenantId:string;channel:string;recipientHash:string;recipientId:string;principalId:string;routingRevision:number;registryIds:string[]}):Promise<'eligible'|'denied'|'unavailable'>{
    const validated=I4RecipientReadSchema.safeParse({recipientId:input.recipientId,principalId:input.principalId,routingRevision:input.routingRevision,registryIds:input.registryIds});
    if(!validated.success||!input.tenantId?.trim()||!input.recipientHash?.trim()||!['email','whatsapp'].includes(input.channel))return 'unavailable';
    const ref=validated.data,job=input;
    const current=async()=>{
      const owner=await this.routing.readVersioned(job.tenantId);if(!owner)return 'unavailable' as const;
      if(owner.routingRevision!==ref.routingRevision)return 'denied' as const;
      const recipients=owner.recipients.filter(x=>x.id===ref.recipientId&&x.channel===job.channel);
      if(recipients.length!==1||recipients[0].i4Binding?.principalId!==ref.principalId||recipients[0].i4Binding?.consent!=='opted_in'||
        hashDeliveryRecipient(job.channel==='whatsapp'?recipients[0].contact.replace(/^whatsapp:/i,'').replace(/^\+/,''):recipients[0].contact)!==job.recipientHash)return 'denied' as const;
      return 'eligible' as const;
    };
    try{
      const before=await current();if(before!=='eligible')return before;
      const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
      const internalToken=file?readFileSync(file,'utf8').trim():process.env.INTERNAL_SERVICE_TOKEN?.trim();if(!internalToken)return 'unavailable';
      this.client??=createInternalTcpClient({hostEnvKeys:['IAM_SERVICE_HOST','IAM_HOST'],portEnvKeys:['IAM_SERVICE_PORT','IAM_PORT'],defaultHost:'iam-service'});
      const result=await firstValueFrom(this.client.send<unknown>({cmd:'iam.allowed_cameras.resolve'},{tenantId:job.tenantId,internalToken,
        body:{principalType:'user',principalIds:[ref.principalId],permissionId:'alerts.alerts.read'}}).pipe(timeout(5000)));
      const allowed=z.object({data:z.array(z.string())}).passthrough().safeParse(result);if(!allowed.success)return 'unavailable';
      const after=await current();if(after!=='eligible')return after;
      return ref.registryIds.every(id=>allowed.data.data.includes(id))?'eligible':'denied';
    }catch{return 'unavailable';}
  }
  onModuleDestroy() { this.client?.close(); }
}
