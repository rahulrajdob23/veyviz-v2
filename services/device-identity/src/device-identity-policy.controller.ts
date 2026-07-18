import { Controller, HttpException } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { requireDeviceIdentityInternalToken } from './auth/internal-auth';
import {
  DeviceIdentityMessage,
  DeviceIdentityPolicyService,
} from './device-identity-policy.service';

@Controller()
export class DeviceIdentityPolicyController {
  constructor(private readonly policy: DeviceIdentityPolicyService) {}

  @MessagePattern({ cmd: 'device.bootstrap-token.issue' })
  issueBootstrapToken(@Payload() payload: DeviceIdentityMessage) {
    return this.checked(payload, () => this.policy.issueBootstrapToken(payload));
  }

  @MessagePattern({ cmd: 'device.certificate.active' })
  getActiveCertificate(@Payload() payload: DeviceIdentityMessage) {
    return this.checked(payload, () => this.policy.getActiveCertificate(payload));
  }

  @MessagePattern({ cmd: 'device.mappings.violations' })
  listMappingViolations(@Payload() payload: DeviceIdentityMessage) {
    return this.checked(payload, () => this.policy.listMappingViolations(payload));
  }

  private async checked<T>(payload: DeviceIdentityMessage, action: () => Promise<T>) {
    try {
      requireDeviceIdentityInternalToken(payload);
      return await action();
    } catch (error) {
      if (error instanceof RpcException) throw error;
      if (error instanceof HttpException) {
        const response = error.getResponse();
        const message =
          typeof response === 'string' ? response : readRpcMessage(response) || error.message;
        throw new RpcException({ statusCode: error.getStatus(), message });
      }
      throw new RpcException({ statusCode: 500, message: 'device identity internal error' });
    }
  }
}

function readRpcMessage(response: object) {
  const message = (response as { message?: unknown }).message;
  if (typeof message === 'string' && message.trim()) return message.trim();
  if (!Array.isArray(message)) return '';
  return message.filter((item) => typeof item === 'string').join('; ');
}
