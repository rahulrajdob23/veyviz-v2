import {of} from 'rxjs';
import {hashDeliveryRecipient} from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import {NotificationRecipientAuthority} from './notification-recipient-authority';
it('uses the same actual directory and all-camera IAM check for read and existing delivery authority',async()=>{
  const previous=process.env.INTERNAL_SERVICE_TOKEN,previousFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN='fixture';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  try{const book={routingRevision:2,recipients:[{id:'desk',channel:'email',contact:'desk@example.invalid',i4Binding:{principalId:'principal',consent:'opted_in'}}]};
    const authority=new NotificationRecipientAuthority({readVersioned:jest.fn(async()=>book)} as never),send=jest.fn(()=>of({data:['camera-a','camera-b']}));Reflect.set(authority,'client',{send,close:jest.fn()});
    const input={tenantId:'tenant',channel:'email',recipientHash:hashDeliveryRecipient('desk@example.invalid'),recipientId:'desk',principalId:'principal',routingRevision:2,registryIds:['camera-a','camera-b']};
    expect(await authority.assessRecipient(input)).toBe('eligible');
    expect(await authority.assess({tenantId:input.tenantId,channel:input.channel,recipientHash:input.recipientHash,i4Reference:{version:1,decisionKey:'a'.repeat(64),recipientId:input.recipientId,principalId:input.principalId,routingRevision:2,registryIds:input.registryIds}})).toBe('eligible');
    expect(await authority.assessRecipient({...input,registryIds:['camera-a','foreign']})).toBe('denied');
    expect(await authority.assessRecipient({...input,registryIds:['camera-a','camera-a']})).toBe('unavailable');
    expect(await authority.assess({tenantId:input.tenantId,channel:input.channel,recipientHash:input.recipientHash,i4Reference:{recipientId:'desk'}})).toBe('unavailable');
  }finally{if(previous===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=previous;if(previousFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=previousFile;}
});
