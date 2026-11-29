import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { ForensicsNativeDisposeRequestSchema, ForensicsNativeDisposeResponseSchema, PhotoSubjectPurgeDisposeRequestSchema } from '@veyviz/contracts';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { issueForensicsDependencyJwt } from './dependency-auth';

@Injectable()
export class ForensicsDependencyClient implements OnModuleDestroy {
  private readonly client: ClientProxy = createInternalTcpClient({
    hostEnvKeys: ['FORENSICS_DEPENDENCY_FACADE_HOST'],
    portEnvKeys: ['FORENSICS_DEPENDENCY_FACADE_PORT'],
    defaultHost: 'forensics-dependency-facade',
    defaultPort: 7011,
    tlsEnabledEnvKeys: ['FORENSICS_DEPENDENCY_FACADE_TLS_ENABLED'],
    tlsDefault: false,
  });

  async onModuleDestroy() {
    await this.client.close();
  }

  async send<T>(command: string, payload: Record<string, unknown>): Promise<T> {
    const tenantId = typeof payload.tenantId === 'string' ? payload.tenantId.trim() : '';
    if (!tenantId) throw new Error('tenantId is required for forensics dependency calls');
    if (command === 'forensics.evidence.native-dispose') ForensicsNativeDisposeRequestSchema.parse(payload);
    if (command === 'forensics.photo.native-dispose') PhotoSubjectPurgeDisposeRequestSchema.parse(payload);
    const internalToken = await issueForensicsDependencyJwt(command, tenantId);
    const reply = this.client.send<T>(
        { cmd: 'forensics.dependencies.execute' },
        { tenantId, command, payload, internalToken },
      );
    const disposal = command === 'forensics.evidence.native-dispose' || command === 'forensics.photo.native-dispose';
    const bounded = disposal || command === 'tenancy.tenant.purge_authorize_owner' ||
      command === 'integration.subscriptions.forensics-delivery.acquire' ||
      command === 'integration.subscriptions.forensics-delivery.release';
    const result = await firstValueFrom(bounded ? reply.pipe(timeout(15_000)) : reply);
    return disposal ? ForensicsNativeDisposeResponseSchema.parse(result) as T : result;
  }
}
