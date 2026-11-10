import {BadRequestException,ForbiddenException,Injectable,Optional,ServiceUnavailableException} from '@nestjs/common';
import {ClientProxy} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {MeasurementConfigProjectionV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';
import {createInternalTcpClient} from '../../common/internal-tcp-client';
import {withInternalToken} from '../../common/internal-payload';
import type {RequestUser} from '../../auth/types';
import {readMeasurementWorkHeader} from '../../common/measurement-work-header';
import {MeasurementWorkGatewayClient} from './measurement-work-gateway.client';
import {PermissionsResolverService} from '../../auth/permissions-resolver.service';
import {getPrincipalIds} from '../../common/request-principal';
import {MeasurementCurrentOutputResultSchema} from '@veyviz/contracts/dist/measurement-current-output-v1';
@Injectable()
export class CameraCalibrationReadinessService {
 private readonly topologyClient:ClientProxy;
 constructor(@Optional() private readonly measurementWork?:MeasurementWorkGatewayClient,@Optional() private readonly permissions?:PermissionsResolverService){
  this.topologyClient=createInternalTcpClient({hostEnvKeys:['TOPOLOGY_SERVICE_HOST','TOPOLOGY_HOST'],portEnvKeys:['TOPOLOGY_SERVICE_PORT','TOPOLOGY_PORT'],defaultHost:'topology-service'});
 }
 async ingest(tenantId:string,body:Record<string,unknown>,user?:RequestUser,workHeader?:unknown){
  if(user?.principalType!=='client'||user.authnMethod!=='service-client-mtls'||user.tenantId!==tenantId||!user.sub?.trim())throw new ForbiddenException('Readiness requires its authenticated service client');
  const claim=readMeasurementWorkHeader(workHeader),registryId=String(body.registryId??'');
  const issued=await firstValueFrom(this.topologyClient.send<{data:unknown}>({cmd:'measurement-config-projection.read'},withInternalToken({tenantId,registryId})).pipe(timeout(5000)));
  const parsed=MeasurementConfigProjectionV2Schema.safeParse(issued?.data);
  if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.registryId!==registryId)throw new ServiceUnavailableException('Current readiness binding configuration unavailable');
  const projection=parsed.data,enabled=projection.bindings.filter(binding=>binding.enabled);
  let assignmentAuthority:unknown;
  {
   if(!this.measurementWork)throw new ServiceUnavailableException('Current readiness assignment authority unavailable');
   let legacyIds=enabled.map(binding=>binding.measurementBindingId);
   if(!claim&&Array.isArray(body.ruleReadiness)&&body.ruleReadiness.length){
    legacyIds=body.ruleReadiness.flatMap((value:unknown)=>{
     if(!value||typeof value!=='object')throw new BadRequestException('Invalid legacy readiness rule');
     const rule=value as {ruleId?:string;geometryId?:string;supportedMetricKinds?:string[]};
     const explicit=enabled.filter(binding=>binding.geometryId===rule.geometryId&&(binding.measurementBindingId===rule.ruleId||projection.rules.some(owner=>owner.ruleId===rule.ruleId&&owner.measurementBindingIds.includes(binding.measurementBindingId))));
     if(explicit.length)return explicit.map(binding=>binding.measurementBindingId);
     const metric=(kind:string)=>kind==='occupancy'?'count':kind==='dwell'?'dwell_seconds':kind;
     const unique=enabled.filter(binding=>binding.geometryId===rule.geometryId&&rule.supportedMetricKinds?.includes(metric(binding.measurementKind)));
     if(unique.length!==1)throw new ForbiddenException('Legacy readiness binding is ambiguous; configure explicit work');
     return [unique[0].measurementBindingId];
    });
   }
   const resolved=await this.measurementWork.authorize(tenantId,registryId,claim?undefined:[...new Set(legacyIds)].sort(),user,claim);
   if(resolved){
    if(resolved.calibrationVersion!==body.calibrationVersion||resolved.calibrationVersion!==projection.calibrationVersion||resolved.projectionSeq!==projection.projectionSeq)
     throw new ForbiddenException('Readiness configuration changed');
    if(body.status==='ready'&&body.appliedAt){
     const rules=Array.isArray(body.ruleReadiness)?body.ruleReadiness as Array<Record<string,unknown>>:[];
     for(const id of resolved.fence.measurementBindingIds){
      const binding=enabled.find(row=>row.measurementBindingId===id);
      const kind=binding?.measurementKind==='occupancy'?'count':binding?.measurementKind==='dwell'?'dwell_seconds':binding?.measurementKind;
      if(!binding||!rules.some(rule=>rule.geometryId===binding.geometryId&&rule.status==='ready'&&Array.isArray(rule.supportedMetricKinds)&&rule.supportedMetricKinds.includes(kind)&&
       (rule.ruleId===id||projection.rules.some(owner=>owner.ruleId===rule.ruleId&&owner.measurementBindingIds.includes(id)))))throw new BadRequestException('Applied receipt must confirm every assigned binding');
     }
    }
    assignmentAuthority={...resolved,streamVariant:body.streamVariant};
   }
  }
  return firstValueFrom(this.topologyClient.send({cmd:'camera-calibration-readiness.ingest'},withInternalToken({tenantId,body:{...body,workerId:user.sub},
   ...(assignmentAuthority?{assignmentAuthority}:{})})).pipe(timeout(5000)));
 }
 get(tenantId:string,registryId:string,view?:string,user?:RequestUser,sourceIp?:string){
  if(view!==undefined&&view!=='assignments-v1'&&view!=='output-v1')throw new BadRequestException('Invalid readiness view');
  if(view!=='output-v1')return firstValueFrom(this.topologyClient.send({cmd:'camera-calibration-readiness.get'},withInternalToken({tenantId,registryId,...(view?{view}:{})})).pipe(timeout(5000)));
  return this.getOutput(tenantId,registryId,user,sourceIp);
 }
 private async getOutput(tenantId:string,registryId:string,user?:RequestUser,sourceIp?:string){
  const view='output-v1';
  const requireScope=async()=>{
   if(!this.permissions||!user?.sub?.trim()||user.tenantId!==tenantId||(user.principalType&&user.principalType!=='user'))throw new ForbiddenException('Current output unavailable');
   const allowed=await this.permissions.resolveAllowedCameraIds(tenantId,'user',getPrincipalIds(user),'topology.polygons.read',sourceIp);
   if(!Array.isArray(allowed)||!allowed.includes(registryId))throw new ForbiddenException('Current output unavailable');
  };
  await requireScope();
  const parsed=MeasurementCurrentOutputResultSchema.safeParse(await firstValueFrom(this.topologyClient.send({cmd:'camera-calibration-readiness.get'},withInternalToken({tenantId,registryId,view})).pipe(timeout(10000))));
  if(!parsed.success||parsed.data.data.tenantId!==tenantId||parsed.data.data.registryId!==registryId)throw new ServiceUnavailableException('Current output unavailable');
  await requireScope();return parsed.data;
 }
}
