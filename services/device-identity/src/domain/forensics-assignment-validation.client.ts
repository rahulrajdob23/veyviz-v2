import { ForbiddenException, Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';
import { firstValueFrom, timeout } from 'rxjs';
import {
  FORENSICS_ASSIGNMENT_VALIDATION_COMMAND,
  FORENSICS_ASSIGNMENT_VALIDATION_ISSUER,
  FORENSICS_ASSIGNMENT_VALIDATION_SUBJECT,
  FORENSICS_ASSIGNMENT_VALIDATION_AUDIENCE,
  FORENSICS_ASSIGNMENT_VALIDATION_PURPOSE,
  ForensicsAssignmentValidationRequestSchema,
  ForensicsAssignmentValidationResponseSchema,
  ForensicsAssignmentCameraReferencesSchema,
} from '@veyviz/contracts/dist/forensics-assignment-validation-v1';
import type { AiAssignmentValidator, AssignmentValidationRequest } from './service-client-ai-assignment';
import { internalClientTlsOptions } from './internal-client-tls';
import { TopologyIdentityDependenciesClient } from './topology-identity-dependencies.client';

@Injectable()
export class ForensicsAssignmentValidationClient implements AiAssignmentValidator, OnModuleDestroy {
  private readonly client: ClientProxy;
  constructor(private readonly topology: TopologyIdentityDependenciesClient) {
    const host = process.env.FORENSICS_SERVICE_HOST?.trim() || 'forensics-service';
    const port = Number(process.env.FORENSICS_SERVICE_PORT ?? 7001);
    this.client = ClientProxyFactory.create({ transport: Transport.TCP, options: {
      host, port: Number.isSafeInteger(port) && port > 0 && port <= 65535 ? port : 7001,
      tlsOptions: internalClientTlsOptions(host, 'FORENSICS_SERVICE_TLS_ENABLED'),
    } });
  }
  async validate(request: AssignmentValidationRequest) {
    const deadline = Date.now() + 5000;
    const body = ForensicsAssignmentValidationRequestSchema.parse({
      tenantId: request.tenantId, serviceClientId: request.serviceClientId,
      requestedCapabilityVersions: request.requestedCapabilityVersions, kinds: request.kinds,
    });
    const file = process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE?.trim();
    const secret = (file && existsSync(file) ? readFileSync(file, 'utf8').trim() : '') ||
      process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET?.trim();
    if (!secret || Buffer.byteLength(secret) < 32)
      throw new ServiceUnavailableException('AI assignment validation authentication is unavailable');
    const now = Math.floor(Date.now() / 1000);
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ tokenUse: 'internal_service',
      purpose: FORENSICS_ASSIGNMENT_VALIDATION_PURPOSE, tenantId: request.tenantId,
      iss: FORENSICS_ASSIGNMENT_VALIDATION_ISSUER, aud: FORENSICS_ASSIGNMENT_VALIDATION_AUDIENCE,
      sub: FORENSICS_ASSIGNMENT_VALIDATION_SUBJECT, iat: now, exp: now + 60, jti: randomUUID() })}`;
    const token = `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
    let profile;
    try {
      const raw = await firstValueFrom(this.client.send({ cmd: FORENSICS_ASSIGNMENT_VALIDATION_COMMAND },
        { tenantId: request.tenantId, internalToken: token, body }).pipe(timeout(5000)));
      profile = ForensicsAssignmentValidationResponseSchema.parse(raw).data;
    } catch (error) {
      const status = error && typeof error === 'object' && 'statusCode' in error ? error.statusCode : undefined;
      if (status === 400 || status === 403)
        throw new ForbiddenException('AI assignment profile is unavailable or unauthorized');
      throw new ServiceUnavailableException('AI assignment source owner validation is unavailable');
    }
    let references;
    try { references = ForensicsAssignmentCameraReferencesSchema.parse(await this.topology.listCameraReferences(request.tenantId)).data; }
    catch { throw new ServiceUnavailableException('AI assignment topology references are unavailable'); }
    const selectedScopes = new Set(request.scopeRefs);
    const relations: Array<{ cameraRef: string; scopeRef: string }> = [];
    const index = new Map<string, typeof references>();
    for (const row of references) for (const key of new Set([row.id, row.cameraId].filter((id): id is string => Boolean(id)))) {
      const values = index.get(key) ?? []; values.push(row); index.set(key, values);
    }
    const coveredCameras = new Set<string>(), coveredScopes = new Set<string>();
    for (const cameraRef of request.cameraRefs) {
      if (Date.now() >= deadline) throw new ServiceUnavailableException('AI assignment validation exceeds time budget');
      const matches = index.get(cameraRef) ?? [];
      if (matches.length !== 1) throw new ForbiddenException('AI assignment camera is unavailable or ambiguous');
      const camera = matches[0];
      if (camera.siteId && camera.siteId === camera.zoneId && selectedScopes.has(camera.siteId))
        throw new ForbiddenException('AI assignment scope kind is ambiguous');
      for (const [scopeKind, scopeRef] of [['site', camera.siteId], ['zone', camera.zoneId]] as const) {
        if (!scopeRef || !selectedScopes.has(scopeRef)) continue;
        if (Date.now() >= deadline) throw new ServiceUnavailableException('AI assignment validation exceeds time budget');
        let checked;
        try { checked = await this.topology.validateMappings(request.tenantId,
          [request.connectorAgentId], [{ cameraId: cameraRef, agentId: request.connectorAgentId }],
          { cameraRef, connectorAgentId: request.connectorAgentId, scopeKind, scopeRef }); }
        catch { throw new ServiceUnavailableException('AI assignment topology scope validation is unavailable'); }
        if (!checked || typeof checked !== 'object' || !('valid' in checked) || checked.valid !== true ||
          !('aiScopeValid' in checked) || checked.aiScopeValid !== true)
          throw new ForbiddenException('AI assignment scope is unavailable');
        relations.push({ cameraRef, scopeRef });
        coveredCameras.add(cameraRef); coveredScopes.add(scopeRef);
        if (relations.length > 10000) throw new ServiceUnavailableException('AI assignment relations exceed read limit');
      }
    }
    if (request.cameraRefs.some(camera => !coveredCameras.has(camera)) ||
      request.scopeRefs.some(scope => !coveredScopes.has(scope)))
      throw new ForbiddenException('AI assignment scope is not associated with every selection');
    return { ...profile, scopeCameraRelations: relations };
  }
  async onModuleDestroy() { await this.client.close(); }
}
