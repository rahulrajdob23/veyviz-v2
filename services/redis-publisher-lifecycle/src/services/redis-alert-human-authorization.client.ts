import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { request } from 'node:https';
import { RedisAlertPublisherAuthorizationIntentV1Schema, RedisAlertPublisherAuthorizationResultV1Schema, REDIS_ALERT_PUBLISHER_AUTHORIZATION_PATH, type RedisAlertPublisherAuthorizationIntentV1 } from '@veyviz/contracts/dist/redis-alert-publisher-mapping-v1';

@Injectable()
export class RedisAlertHumanAuthorizationClient {
  async authorize(intent:RedisAlertPublisherAuthorizationIntentV1,bearer:unknown,actorId:unknown):Promise<()=>void>{
    const parsed=RedisAlertPublisherAuthorizationIntentV1Schema.parse(intent);
    if(process.env.REDIS_ALERT_MAPPING_AUTHORIZATION_ORIGIN!=='https://staging.veyviz.com'||
      process.env.REDIS_ALERT_MAPPING_AUTHORIZATION_EDGE_IPV4!=='8.233.188.49'||typeof bearer!=='string'||
      !/^[^\s]+$/.test(bearer)||bearer.length>8192||typeof actorId!=='string'||!actorId.trim())throw this.unavailable();
    const started=Date.now(),payload=JSON.stringify(parsed);
    let raw:string;
    try{raw=await new Promise<string>((resolve,reject)=>{
      let response:import('node:http').IncomingMessage|undefined,settled=false;
      const fail=()=>{if(settled)return;settled=true;clearTimeout(timer);response?.destroy();req.destroy();reject(this.unavailable());};
      const req=request({host:'8.233.188.49',port:443,servername:'staging.veyviz.com',method:'POST',
        path:REDIS_ALERT_PUBLISHER_AUTHORIZATION_PATH,rejectUnauthorized:true,minVersion:'TLSv1.2',agent:false,
        headers:{host:'staging.veyviz.com','content-type':'application/json',authorization:`Bearer ${bearer}`,'content-length':Buffer.byteLength(payload)}},res=>{
        response=res;if(res.statusCode!==200){fail();return;}
        const chunks:Buffer[]=[];let size=0;res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>16384){fail();return;}chunks.push(chunk);});
        res.on('end',()=>{if(settled)return;settled=true;clearTimeout(timer);resolve(Buffer.concat(chunks).toString('utf8'));});res.on('error',fail);
      });
      const timer=setTimeout(fail,3000);req.on('error',fail);req.end(payload);
    });}catch{throw this.unavailable();}
    try{const reply=RedisAlertPublisherAuthorizationResultV1Schema.parse(JSON.parse(raw));const observed=Date.parse(reply.authorizedAt),now=Date.now();
      if(JSON.stringify(reply.intent)!==JSON.stringify(parsed)||reply.actorId!==actorId||!Number.isFinite(observed)||observed<started-1000||observed>now+1000||now-observed>5000)throw this.unavailable();
      const deadline=observed+5000;return ()=>{const current=Date.now();if(current<now||current>deadline)throw this.unavailable();};
    }catch{throw this.unavailable();}
  }
  private unavailable(){return new ServiceUnavailableException('Human authorization unavailable');}
}
