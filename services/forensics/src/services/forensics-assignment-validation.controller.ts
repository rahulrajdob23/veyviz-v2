import { Controller, ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import { jwtVerify } from 'jose';
import { ZodError } from 'zod';
import {
  FORENSICS_ASSIGNMENT_VALIDATION_ISSUER,
  FORENSICS_ASSIGNMENT_VALIDATION_SUBJECT,
  FORENSICS_ASSIGNMENT_VALIDATION_AUDIENCE,
  FORENSICS_ASSIGNMENT_VALIDATION_PURPOSE,
} from '@veyviz/contracts/dist/forensics-assignment-validation-v1';
import { ForensicsAiExecutionConfigService } from './forensics-ai-execution-config.service';

@Controller()
export class ForensicsAssignmentValidationController {
  constructor(private readonly configurations: ForensicsAiExecutionConfigService) {}

  @MessagePattern({ cmd: 'forensics.ai-assignment.validate' })
  async validate(@Payload() input: { tenantId?: string; internalToken?: string; body?: unknown }) {
    try {
      const file = process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE?.trim();
      const secret = (file && existsSync(file) ? readFileSync(file, 'utf8').trim() : '') ||
        process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET?.trim();
      if (!secret || Buffer.byteLength(secret) < 32)
        throw new ServiceUnavailableException('AI assignment validation authentication is unavailable');
      let claims;
      try {
        claims = (await jwtVerify(input.internalToken ?? '', new TextEncoder().encode(secret), {
          issuer: FORENSICS_ASSIGNMENT_VALIDATION_ISSUER,
          subject: FORENSICS_ASSIGNMENT_VALIDATION_SUBJECT,
          audience: FORENSICS_ASSIGNMENT_VALIDATION_AUDIENCE,
          algorithms: ['HS256'], clockTolerance: 10,
        })).payload;
      } catch { throw new ForbiddenException('AI assignment validation identity is unauthorized'); }
      const now = Math.floor(Date.now() / 1000);
      if (claims.tokenUse !== 'internal_service' || claims.purpose !== FORENSICS_ASSIGNMENT_VALIDATION_PURPOSE ||
        !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) ||
        claims.iat! > now + 10 || claims.exp! <= now - 10 || claims.exp! <= claims.iat! ||
        claims.exp! - claims.iat! > 60 || typeof claims.jti !== 'string' || !claims.jti.trim() || claims.jti.length > 128 ||
        !input.tenantId || claims.tenantId !== input.tenantId || !input.body || typeof input.body !== 'object' ||
        !('tenantId' in input.body) || input.body.tenantId !== input.tenantId)
        throw new ForbiddenException('AI assignment validation identity is unauthorized');
      return { data: await this.configurations.validateAssignmentProfile(input.body) };
    } catch (error) {
      const statusCode = error instanceof ZodError ? 400 : error instanceof HttpException ? error.getStatus() : 503;
      throw new RpcException({ statusCode, message: statusCode === 400 ? 'Invalid Forensics assignment profile' :
        statusCode === 403 ? 'AI assignment validation access denied' : 'AI assignment validation unavailable' });
    }
  }
}
