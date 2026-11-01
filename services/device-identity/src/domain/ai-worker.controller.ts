import { Controller, HttpException } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { requireDeviceIdentityInternalToken } from '../auth/internal-auth';
import { AiWorkerAuthorityService } from './ai-worker-authority.service';
import { DeviceIdentityStore } from '../persistence/device-identity.store';

@Controller()
export class AiWorkerController {
  constructor(private readonly authority: AiWorkerAuthorityService, private readonly store?: DeviceIdentityStore) {}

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
  acknowledgeMeasurementWork(@Payload() input:Record<string,unknown>){return this.checked(input,request=>{if(!this.store)throw new Error('Measurement store unavailable');return this.store.acknowledgeMeasurementWork(request);});}

  private async checked(
    input: Record<string, unknown>,
    action: (input: Record<string, unknown>) => Promise<unknown>,
  ) {
    try {
      requireDeviceIdentityInternalToken(input as { internalToken?: string });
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
