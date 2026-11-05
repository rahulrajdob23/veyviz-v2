import {ForbiddenException,HttpException,Injectable,ServiceUnavailableException,UnauthorizedException,type OnModuleDestroy} from '@nestjs/common';
import type {ClientProxy} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {POLICY_LOCATION_COMMANDS,PolicyLocationSaveV1Schema,PolicyLocationReadV1Schema,PolicyLocationCurrentV1Schema,
  PolicyLocationSaveRequestV1Schema,PolicyLocationReadRequestV1Schema,PolicyLocationCurrentRequestV1Schema,
  PolicyLocationReadResultV1Schema,PolicyLocationCurrentResultV1Schema,type PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
import type {RequestUser} from '../../auth/types';
import {PermissionsResolverService} from '../../auth/permissions-resolver.service';
import {getPrincipalIds,requireTenant} from '../../common/request-principal';
import {createInternalTcpClient} from '../../common/internal-tcp-client';
import {withInternalToken} from '../../common/internal-payload';
import {extractRpcStatusCode} from '../../common/rpc-http-error';

type Permission='alerts.response_policies.read'|'alerts.response_policies.configure';
@Injectable()
export class PolicyLocationGatewayService implements OnModuleDestroy{
  private readonly owner:ClientProxy;
  constructor(private readonly permissions:PermissionsResolverService){this.owner=createInternalTcpClient({hostEnvKeys:['TOPOLOGY_SERVICE_HOST','TOPOLOGY_HOST'],
    portEnvKeys:['TOPOLOGY_SERVICE_PORT','TOPOLOGY_PORT'],defaultHost:'topology-service'});}
  private async context(tenantId:string,permissionId:Permission,user?:RequestUser,sourceIp?:string){
    const tenant=requireTenant(tenantId);
    if(!user?.sub?.trim()||user.tenantId!==tenant||(user.principalType&&user.principalType!=='user'))throw new UnauthorizedException('An authenticated tenant user is required');
    const allowedCameraIds=await this.permissions.resolveAllowedCameraIds(tenant,'user',getPrincipalIds(user),permissionId,sourceIp);
    if(!Array.isArray(allowedCameraIds))throw new ServiceUnavailableException('policy_location_unavailable');
    return {tenantId:tenant,actorId:user.sub.trim(),actorType:'user' as const,permissionId,allowedCameraIds};
  }
  private async rpc(command:string,payload:unknown){
    try{
      const request=command===POLICY_LOCATION_COMMANDS.save?this.owner.send<unknown>({cmd:POLICY_LOCATION_COMMANDS.save},payload):
        command===POLICY_LOCATION_COMMANDS.read?this.owner.send<unknown>({cmd:POLICY_LOCATION_COMMANDS.read},payload):
        command===POLICY_LOCATION_COMMANDS.current?this.owner.send<unknown>({cmd:POLICY_LOCATION_COMMANDS.current},payload):null;
      if(!request)throw new ServiceUnavailableException('policy_location_unavailable');
      return await firstValueFrom(request.pipe(timeout(5000)));
    }
    catch(error){const status=extractRpcStatusCode(error);throw new HttpException('policy_location_unavailable',status&&[400,401,403,404,409].includes(status)?status:503);}
  }
  private assert(location:PolicyLocationV1,tenantId:string,allowedCameraIds:string[]){
    if(location.tenantId!==tenantId||location.members.some(member=>!allowedCameraIds.includes(member.registryId)))throw new ForbiddenException('policy_location_unavailable');
  }
  async save(raw:unknown,tenantId:string,user?:RequestUser,sourceIp?:string){
    const body=PolicyLocationSaveV1Schema.parse(raw),context=await this.context(tenantId,'alerts.response_policies.configure',user,sourceIp);
    if(body.definition.members.some(member=>!context.allowedCameraIds.includes(member.registryId)))throw new ForbiddenException('policy_location_unavailable');
    const parsed=PolicyLocationReadResultV1Schema.safeParse(await this.rpc(POLICY_LOCATION_COMMANDS.save,PolicyLocationSaveRequestV1Schema.parse(withInternalToken({...context,body}))));
    if(!parsed.success)throw new ServiceUnavailableException('policy_location_unavailable');const result=parsed.data;
    if(result.data.locationId!==body.definition.locationId||result.data.revision!==body.expectedRevision+1||result.data.siteId!==body.definition.siteId||
      result.data.name!==body.definition.name||result.data.enabled!==body.definition.enabled||result.data.createdBy!==context.actorId||JSON.stringify(result.data.members)!==JSON.stringify(body.definition.members))throw new ServiceUnavailableException('policy_location_unavailable');
    const fresh=await this.context(tenantId,'alerts.response_policies.configure',user,sourceIp);this.assert(result.data,fresh.tenantId,fresh.allowedCameraIds);return result;
  }
  async read(raw:unknown,tenantId:string,user?:RequestUser,sourceIp?:string){
    const body=PolicyLocationReadV1Schema.parse(raw),context=await this.context(tenantId,'alerts.response_policies.read',user,sourceIp);
    const parsed=PolicyLocationReadResultV1Schema.safeParse(await this.rpc(POLICY_LOCATION_COMMANDS.read,PolicyLocationReadRequestV1Schema.parse(withInternalToken({...context,...body}))));
    if(!parsed.success)throw new ServiceUnavailableException('policy_location_unavailable');const result=parsed.data;
    if(result.data.locationId!==body.locationId)throw new ServiceUnavailableException('policy_location_unavailable');
    const fresh=await this.context(tenantId,'alerts.response_policies.read',user,sourceIp);this.assert(result.data,fresh.tenantId,fresh.allowedCameraIds);return result;
  }
  async current(raw:unknown,tenantId:string,user?:RequestUser,sourceIp?:string){
    const body=PolicyLocationCurrentV1Schema.parse(raw),context=await this.context(tenantId,'alerts.response_policies.read',user,sourceIp);
    const parsed=PolicyLocationCurrentResultV1Schema.safeParse(await this.rpc(POLICY_LOCATION_COMMANDS.current,PolicyLocationCurrentRequestV1Schema.parse(withInternalToken({...context,...body}))));
    if(!parsed.success)throw new ServiceUnavailableException('policy_location_unavailable');const result=parsed.data;
    if(!result.data.location.enabled||result.data.location.locationId!==body.locationId||result.data.location.revisionId!==body.revisionId)throw new ServiceUnavailableException('policy_location_unavailable');
    const fresh=await this.context(tenantId,'alerts.response_policies.read',user,sourceIp);this.assert(result.data.location,fresh.tenantId,fresh.allowedCameraIds);return result;
  }
  onModuleDestroy(){this.owner.close();}
}
