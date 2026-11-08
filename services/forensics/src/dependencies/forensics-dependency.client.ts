import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { ForensicsNativeDisposeRequestSchema, ForensicsNativeDisposeResponseSchema } from '@veyviz/contracts';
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
    const internalToken = await issueForensicsDependencyJwt(command, tenantId);
    const reply = this.client.send<T>(
        { cmd: 'forensics.dependencies.execute' },
        { tenantId, command, payload, internalToken },
      );
    const result = await firstValueFrom(command === 'forensics.evidence.native-dispose' || command === 'tenancy.tenant.purge_authorize_owner' ? reply.pipe(timeout(15_000)) : reply);
    return command === 'forensics.evidence.native-dispose' ? ForensicsNativeDisposeResponseSchema.parse(result) as T : result;
  }
}
