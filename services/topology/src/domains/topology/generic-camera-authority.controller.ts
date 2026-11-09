import {BadRequestException,Controller,ForbiddenException,ServiceUnavailableException} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {GENERIC_CAMERA_AUTHORITY_COMMANDS,GenericCameraAuthorityReadV1Schema,GenericCameraAuthorityReadResultV1Schema,GenericCameraAuthorityEnrollV1Schema} from '@veyviz/contracts/dist/generic-camera-authority-v1';
import {requireInternalServiceToken} from '../internal-auth';
import {SitesService} from '../../services/sites.service';
import {IamAuthorizationClient} from '../../services/iam-authorization.client';
import {GenericCameraAuthorityClient} from '../../services/generic-camera-authority.client';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {GenericCameraScopeCommandService} from '../../services/generic-camera-scope-command.service';

@Controller()
export class GenericCameraAuthorityController {
  constructor(private readonly owner:GenericCameraScopeCommandService,private readonly sites:SitesService,private readonly iam:IamAuthorizationClient,private readonly remote:GenericCameraAuthorityClient){}
  @MessagePattern({cmd:GENERIC_CAMERA_AUTHORITY_COMMANDS.read})
  async read(@Payload() raw:unknown){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new BadRequestException('Invalid camera authority request');
    const {internalToken,...body}=raw as Record<string,unknown>;
    if(typeof internalToken!=='string')throw new BadRequestException('Invalid camera authority request');
    requireInternalServiceToken({internalToken},'topology camera authority');
    const input=GenericCameraAuthorityReadV1Schema.safeParse(body);
    if(!input.success)throw new BadRequestException('Invalid camera authority request');
    return GenericCameraAuthorityReadResultV1Schema.parse(await this.owner.readCommand(input.data.tenantId,input.data.commandId));
  }  @MessagePattern({cmd:GENERIC_CAMERA_AUTHORITY_COMMANDS.enroll})
  async enroll(@Payload() raw:unknown){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new BadRequestException('Invalid camera enrollment');
    const {internalToken,...body}=raw as Record<string,unknown>;
    if(typeof internalToken!=='string')throw new BadRequestException('Invalid camera enrollment');
    requireInternalServiceToken({internalToken},'topology camera enrollment');
    const input=GenericCameraAuthorityEnrollV1Schema.safeParse(body);
    if(!input.success)throw new BadRequestException('Invalid camera enrollment');
    const request=input.data,camera=await this.sites.assertActiveCamera(request.registryId,request.tenantId);
    if(camera.id!==request.registryId)throw new ForbiddenException('Camera enrollment scope denied');
    const authorize=async()=>{try{const current=await this.sites.assertActiveCamera(request.registryId,request.tenantId);
      if(current.id!==camera.id||current.siteId!==camera.siteId||current.agentId!==camera.agentId||current.cameraId!==camera.cameraId||current.zoneId!==camera.zoneId||current.permitted===false)return false;
      return await this.iam.hasPolicyConfigurePermission({tenantId:request.tenantId,siteId:camera.siteId,zoneId:camera.zoneId,cameraId:camera.id,principalIds:[request.actorId]});
    }catch{throw new ServiceUnavailableException('Camera enrollment authority unavailable');}};
    if(!await authorize())throw new ForbiddenException('Camera enrollment denied');
    const block=await this.owner.reserve({tenantId:request.tenantId,operation:'camera.enroll',targetId:request.registryId,requestHash:ruleEpisodeHash(request),
      actor:{principalType:'user',principalId:request.actorId,requiredPermission:request.permissionId}},async session=>{
      const current=await this.owner.canonical(session,request.tenantId,request.registryId);
      if(!current.enabled||!current.canonicalScope||current.canonicalScope.siteId!==camera.siteId||current.canonicalScope.agentId!==camera.agentId||
        current.canonicalScope.cameraId!==camera.cameraId||current.canonicalScope.zoneId!==camera.zoneId)throw new ServiceUnavailableException('Camera enrollment scope changed');
      return [current];});
    try{
      await this.owner.block(block,this.remote);await this.owner.apply(block,authorize,async()=>[request.registryId],async()=>undefined);
      const ack=await this.owner.deliver(request.tenantId,block.commandId,this.remote);
      if(ack.members.length!==1||ack.members[0].registryId!==request.registryId||ack.members[0].state!=='confirmed'||ack.members[0].result==='stale')throw new ServiceUnavailableException('Camera enrollment confirmation unavailable');
      return ack;
    }catch(error){try{await this.owner.cancel(block);}catch{/* A committed terminal is recovered from the outbox. */}
      try{await this.owner.deliver(request.tenantId,block.commandId,this.remote);}catch{/* Retain durable recovery. */}throw error;}
  }

}
