import { MeasurementRuntimeSession } from './measurement-runtime-session';
import { MeasurementRuntimeSessionBodySchema, MeasurementRuntimeWorkBodySchema } from '@veyviz/contracts/dist/measurement-runtime-session-v1';
import { Controller, ConflictException, HttpException, Optional } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { requireDeviceIdentityInternalToken, requireMeasurementPlanControlToken } from '../auth/internal-auth';
import { AiWorkerAuthorityService } from './ai-worker-authority.service';
import { DeviceIdentityStore } from '../persistence/device-identity.store';
import { MeasurementPlanIntentClient } from './measurement-plan-intent.client';
import { RuntimeProjectionIntentReadResponseSchema } from '@veyviz/contracts/dist/runtime-projection-intent-v1';
import { MeasurementPlanControlCurrentRequestSchema,
  MeasurementPlanControlCurrentResponseSchema, MeasurementPlanControlAcceptedReceiptSchema,
  MeasurementPlanControlReceiptReadResponseSchema } from '@veyviz/contracts/dist/measurement-plan-control-v1';

@Controller()
export class AiWorkerController {
  constructor(private readonly authority: AiWorkerAuthorityService, private readonly store?: DeviceIdentityStore,
    @Optional() private readonly plans?: MeasurementPlanIntentClient,
    @Optional() private readonly measurementSessions?: MeasurementRuntimeSession) {}

  @MessagePattern({cmd:'device_identity.measurement-runtime.session.v1'})
  createMeasurementRuntimeSession(@Payload() input: Record<string,unknown>) {
    return this.checked(input, async request => {
      if (!this.measurementSessions || typeof request.tenantId !== 'string' || typeof request.clientId !== 'string' || typeof request.certificateFingerprint !== 'string') throw new ConflictException('Measurement session authority unavailable');
      const work = MeasurementRuntimeWorkBodySchema.safeParse(request.body);
      if (work.success) return this.authority.reconcileMeasurementRuntimeWork(
        request.tenantId, request.clientId, request.certificateFingerprint, work.data, this.measurementSessions);
      return this.measurementSessions.create(request.tenantId, request.clientId, request.certificateFingerprint, MeasurementRuntimeSessionBodySchema.parse(request.body));
    });
  }

  @MessagePattern({cmd:'device_identity.ai-plan.control.accept.v1'})
  acceptMeasurementPlanControl(@Payload() input:Record<string,unknown>){
    return this.checked(input,async request=>{
      if(!this.store||!this.plans)throw new Error('Measurement plan owner is unavailable');
      return MeasurementPlanControlAcceptedReceiptSchema.parse(await this.store.acceptMeasurementPlanControl(request,
        (tenantId,eventId)=>this.plans!.readIntent(tenantId,eventId)));
    },requireMeasurementPlanControlToken);
  }

  @MessagePattern({cmd:'device_identity.ai-plan.control.read-acceptance.v1'})
  readMeasurementPlanControlReceipt(@Payload() input:Record<string,unknown>){
    return this.checked(input,async request=>{
      if(!this.store)throw new Error('Measurement plan store is unavailable');
      return MeasurementPlanControlReceiptReadResponseSchema.parse(await this.store.readMeasurementPlanControlReceipt(request));
    },requireMeasurementPlanControlToken);
  }

  @MessagePattern({cmd:'device_identity.ai-plan.control.current.v1'})
  currentMeasurementPlanControl(@Payload() input:Record<string,unknown>){
    return this.checked(input,async request=>{
      const {tenantId}=MeasurementPlanControlCurrentRequestSchema.parse(request);
      if(!this.store)throw new Error('Measurement plan store is unavailable');
      return MeasurementPlanControlCurrentResponseSchema.parse(await this.store.readMeasurementPlanControlAck(tenantId));
    },requireMeasurementPlanControlToken);
  }

  @MessagePattern({ cmd: 'device_identity.ai-worker.resolve' })
  resolve(@Payload() input: Record<string, unknown>) {
    return this.checked(input, (request) => this.authority.resolve(request));
  }

  @MessagePattern({ cmd: 'device_identity.ai-request.authorize' })
  authorizeRequest(@Payload() input: Record<string, unknown>) {
    return this.checked(input, (request) => this.authority.authorizeRequest(request));
  }

  @MessagePattern({ cmd: 'device_identity.ai-request.resolve' })
  resolveRequestAssignment(@Payload() input: Record<string, unknown>) {
    return this.checked(input, (request) => this.authority.resolveRequestAssignment(request));
  }

  @MessagePattern({ cmd: 'device_identity.ai-notice.authorize' })
  authorizeNotice(@Payload() input: Record<string, unknown>) {
    return this.checked(input, (request) => this.authority.authorizeNotice(request));
  }

  @MessagePattern({ cmd: 'device_identity.ai-client.mqtt-grant.v1' })
  mqttGrant(@Payload() input: Record<string, unknown>) {
    return this.checked(input, (request) => this.authority.mqttGrant(request));
  }

  @MessagePattern({ cmd: 'device_identity.ai-client.mqtt-targets.v1' })
  mqttTargets(@Payload() input: Record<string, unknown>) {
    return this.checked(input, (request) => this.authority.mqttTargets(request));
  }

  @MessagePattern({ cmd: 'device_identity.ai-client.mqtt-notice-record.v1' })
  recordMqttNotice(@Payload() input: Record<string, unknown>) {
    return this.checked(input, (request) => this.authority.recordMqttNotice(request));
  }

  @MessagePattern({ cmd: 'device_identity.ai-client.projection-applied.v1' })
  recordProjectionApplied(@Payload() input: Record<string, unknown>) {
    return this.checked(input, (request) => this.authority.recordMqttProjectionApplied(request));
  }

  @MessagePattern({ cmd: 'device_identity.ai-associations.runtime_snapshot' })
  runtimeSnapshot(@Payload() input: Record<string, unknown>) {
    return this.checked(input, (request) => this.authority.runtimeSnapshot(request));
  }

  @MessagePattern({cmd:'device_identity.ai-work.resolve.v1'})
  resolveMeasurementWork(@Payload() input:Record<string,unknown>){return this.checked(input,request=>this.authority.resolveMeasurementWork(request));}

  @MessagePattern({cmd:'device_identity.ai-work.authorize-legacy.v1'})
  authorizeLegacyMeasurementWork(@Payload() input:Record<string,unknown>){return this.checked(input,request=>this.authority.authorizeLegacyMeasurementWork(request));}

  @MessagePattern({cmd:'device_identity.ai-work.camera-snapshot.v1'})
  measurementWorkForCamera(@Payload() input:Record<string,unknown>){return this.checked(input,request=>Object.prototype.hasOwnProperty.call(request,'scopes')?this.authority.measurementWorkForCameras(request):this.authority.measurementWorkForCamera(request));}

  @MessagePattern({cmd:'device_identity.ai-work.acknowledge.v1'})
  acknowledgeMeasurementWork(@Payload() input:Record<string,unknown>){
    return this.checked(input,async()=>{throw new ConflictException('Runtime projection finalization requires both owner deliveries');});
  }

  @MessagePattern({cmd:'device_identity.runtime-projection.intent.read.v1'})
  readRuntimeProjectionIntent(@Payload() input:Record<string,unknown>){
    return this.checked(input,async request=>{
      if(!this.store)throw new Error('Measurement store unavailable');
      return RuntimeProjectionIntentReadResponseSchema.parse(await this.store.readRuntimeProjectionIntent(request));
    });
  }

  private async checked(
    input: Record<string, unknown>,
    action: (input: Record<string, unknown>) => Promise<unknown>,
    authenticate = requireDeviceIdentityInternalToken,
  ) {
    try {
      authenticate(input as { internalToken?: string });
      const { internalToken: _token, ...request } = input;
      return await action(request);
    } catch (error) {
      if (error instanceof HttpException) {
        throw new RpcException({ statusCode: error.getStatus(), message: error.message });
      }
      throw new RpcException({ statusCode: 503, message: 'AI worker authority unavailable' });
    }
  }
}
