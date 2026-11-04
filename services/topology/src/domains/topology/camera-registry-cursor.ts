import {BadRequestException} from '@nestjs/common';
import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';
import {getInternalServiceToken} from '../internal-auth';

const domain='veyviz:topology:camera-registry-cursor:v1';
const lifetimeMs=15*60_000;
export type CameraRegistryCursorScope={tenantId:string;siteId:string;principalType:'user'|'client'|'device';
  principalIds:string[];permissionId:string;sourceIp?:string};
const invalid=()=>new BadRequestException('camera page cursor is invalid');
function binding(scope:CameraRegistryCursorScope){
  return Buffer.from(JSON.stringify([domain,scope.tenantId,scope.siteId,scope.principalType,
    [...new Set(scope.principalIds.map(id=>id.trim()).filter(Boolean))].sort(),scope.permissionId,scope.sourceIp?.trim()||null]));
}

/** An encrypted continuation is a position, never an authorization grant. Each page rechecks IAM. */
export class CameraRegistryCursor{
  constructor(private readonly secret=()=>getInternalServiceToken('topology camera cursor'),private readonly clock=Date.now){}
  private key(){return createHmac('sha256',this.secret()).update(domain).digest();}
  seal(scope:CameraRegistryCursorScope,after:string){
    if(!after||after.length>1024)throw invalid();
    const issuedAt=this.clock();if(!Number.isSafeInteger(issuedAt)||issuedAt<0||!Number.isSafeInteger(issuedAt+lifetimeMs))throw invalid();
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.key(),iv);cipher.setAAD(binding(scope));
    const body=Buffer.concat([cipher.update(JSON.stringify({after,issuedAt,expiresAt:issuedAt+lifetimeMs}),'utf8'),cipher.final()]);
    const cursor=Buffer.concat([Buffer.from([1]),iv,cipher.getAuthTag(),body]).toString('base64url');
    if(cursor.length>4096)throw invalid();return cursor;
  }
  open(scope:CameraRegistryCursorScope,cursor:string){
    try{
      if(typeof cursor!=='string'||!/^[A-Za-z0-9_-]{40,4096}$/.test(cursor))throw invalid();
      const bytes=Buffer.from(cursor,'base64url');
      if(bytes.length<=29||bytes[0]!==1||bytes.toString('base64url')!==cursor)throw invalid();
      const decipher=createDecipheriv('aes-256-gcm',this.key(),bytes.subarray(1,13));
      decipher.setAAD(binding(scope));decipher.setAuthTag(bytes.subarray(13,29));
      const value:unknown=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(29)),decipher.final()]).toString('utf8'));
      if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();
      const data=value as Record<string,unknown>,now=this.clock();
      if(JSON.stringify(Object.keys(data).sort())!==JSON.stringify(['after','expiresAt','issuedAt'])||
        typeof data.after!=='string'||!data.after||data.after.length>1024||
        typeof data.issuedAt!=='number'||!Number.isSafeInteger(data.issuedAt)||data.issuedAt<0||
        typeof data.expiresAt!=='number'||!Number.isSafeInteger(data.expiresAt)||
        data.expiresAt-data.issuedAt!==lifetimeMs||!Number.isSafeInteger(now)||
        data.issuedAt>now+5000||data.expiresAt<=now)throw invalid();
      return data.after;
    }catch{throw invalid();}
  }
}
