jest.mock('node:https',()=>({request:jest.fn()}));
import {EventEmitter} from 'node:events';
import {request} from 'node:https';
import {RedisAlertHumanAuthorizationClient} from './redis-alert-human-authorization.client';

describe('Redis alert human authorization',()=>{
  const previous={...process.env};
  const intent={version:1 as const,nonce:'1a2b3c4d-0000-4000-8000-000000000000',operation:'attach' as const,tenantId:'tenant',publisherId:'publisher',
    producerGeneration:'gen_1',serviceClientId:'client',bodyHash:'a'.repeat(64)};
  afterEach(()=>{jest.useRealTimers();process.env=previous;});
  it('rejects missing or mismatched trusted origin and malformed human bearer before any connection',async()=>{
    const client=new RedisAlertHumanAuthorizationClient();
    for(const [origin,ip,bearer] of [['','8.233.188.49','fixture'],['https://staging.veyviz.com','127.0.0.1','fixture'],
      ['https://staging.veyviz.com','8.233.188.49','bad token']]){
      process.env.REDIS_ALERT_MAPPING_AUTHORIZATION_ORIGIN=origin;process.env.REDIS_ALERT_MAPPING_AUTHORIZATION_EDGE_IPV4=ip;
      await expect(client.authorize(intent,bearer,'actor')).rejects.toThrow('Human authorization unavailable');
    }
  });
  it('pins the HTTPS destination and rejects mismatched nonce, redirect and oversized response',async()=>{
    process.env.REDIS_ALERT_MAPPING_AUTHORIZATION_ORIGIN='https://staging.veyviz.com';
    process.env.REDIS_ALERT_MAPPING_AUTHORIZATION_EDGE_IPV4='8.233.188.49';
    const client=new RedisAlertHumanAuthorizationClient(),mock=jest.mocked(request);
    const reply=(override:Record<string,unknown>={})=>JSON.stringify({version:1,intent:{...intent,...override},principalType:'user',actorId:'actor',
      permission:'topology.service_identity.configure',authorizedAt:new Date().toISOString(),disposition:'mapping_only',runtimeAvailable:false});
    function response(status:number,body:string){mock.mockImplementationOnce(((options:any,callback:any)=>{
      const req=new EventEmitter() as any;req.destroy=()=>req.emit('error',new Error('closed'));
      req.end=()=>queueMicrotask(()=>{const res=new EventEmitter() as any;res.statusCode=status;res.resume=()=>{};callback(res);
        if(status===200){res.emit('data',Buffer.from(body));res.emit('end');}});return req;
    }) as never);}
    response(200,reply());await expect(client.authorize(intent,'fixture','actor')).resolves.toBeUndefined();
    expect(mock.mock.calls[0][0]).toMatchObject({host:'8.233.188.49',port:443,servername:'staging.veyviz.com',rejectUnauthorized:true,method:'POST'});
    for(const changed of [{nonce:'aaaaaaaa-0000-4000-8000-000000000000'},{operation:'create'},{tenantId:'foreign'},
      {publisherId:'other'},{producerGeneration:'gen_2'},{serviceClientId:'other'},{bodyHash:'b'.repeat(64)}]){
      response(200,reply(changed));await expect(client.authorize(intent,'fixture','actor')).rejects.toThrow();
    }
    response(302,'');await expect(client.authorize(intent,'fixture','actor')).rejects.toThrow();
    response(200,'x'.repeat(16385));await expect(client.authorize(intent,'fixture','actor')).rejects.toThrow();
  });
  it('fails a stalled callback at the absolute deadline',async()=>{
    process.env.REDIS_ALERT_MAPPING_AUTHORIZATION_ORIGIN='https://staging.veyviz.com';process.env.REDIS_ALERT_MAPPING_AUTHORIZATION_EDGE_IPV4='8.233.188.49';
    jest.useFakeTimers();jest.mocked(request).mockImplementationOnce((()=>{const req=new EventEmitter() as any;
      req.end=()=>{};req.destroy=()=>req.emit('error',new Error('timeout'));return req;}) as never);
    const pending=new RedisAlertHumanAuthorizationClient().authorize(intent,'fixture','actor');
    const assertion=expect(pending).rejects.toThrow('Human authorization unavailable');jest.advanceTimersByTime(3000);await assertion;
  });
});
