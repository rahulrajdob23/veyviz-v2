import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { MEASUREMENT_PLAN_COMMANDS, MeasurementPlanIntentReadSchema,
  MeasurementPlanIntentReadResponseSchema } from '@veyviz/contracts/dist/measurement-plan-control-v1';
import { MeasurementCountingTenantProofSchema } from '@veyviz/contracts/dist/measurement-ai-plan-v1';
import { internalClientTlsOptions } from './internal-client-tls';

@Injectable()
export class MeasurementPlanIntentClient implements OnModuleDestroy {
  private client: ClientProxy;
  private readonly host = process.env.TENANCY_SERVICE_HOST?.trim() || process.env.TENANCY_HOST?.trim() || 'tenancy-service';
  private readonly port = Number(process.env.TENANCY_SERVICE_PORT || process.env.TENANCY_PORT || 7015);

  constructor() {
    if (!Number.isSafeInteger(this.port) || this.port < 1 || this.port > 65535) throw new Error('Invalid Tenancy service port');
    this.client = this.createClient();
  }

  private createClient() {
    return ClientProxyFactory.create({ transport: Transport.TCP, options: { host: this.host, port: this.port,
      tlsOptions: internalClientTlsOptions(this.host, 'TENANCY_SERVICE_TLS_ENABLED') } });
  }

  async assertCountingTenant(tenantId: string) {
    const file = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = (file ? readFileSync(file, 'utf8') : process.env.INTERNAL_SERVICE_TOKEN)?.trim();
    if (!internalToken) throw new Error('INTERNAL_SERVICE_TOKEN is required');
    const proof = MeasurementCountingTenantProofSchema.parse(await firstValueFrom(
      this.client.send({ cmd: 'tenancy.measurement-ai-plan.read-counting-tenant.v1' }, { tenantId, internalToken }).pipe(timeout(5000)),
    ));
    if (proof.tenantId !== tenantId || proof.status !== 'active') throw new Error('Measurement tenant is unavailable or held');
  }

  async readIntent(tenantId: string, authorityEventId: string) {
    const request = MeasurementPlanIntentReadSchema.parse({ tenantId, authorityEventId });
    const file = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = (file ? readFileSync(file, 'utf8') : process.env.INTERNAL_SERVICE_TOKEN)?.trim();
    if (!internalToken) throw new Error('INTERNAL_SERVICE_TOKEN is required');
    const send = () => firstValueFrom(this.client.send({ cmd: MEASUREMENT_PLAN_COMMANDS.readIntent },
      { ...request, internalToken }).pipe(timeout(5000)));
    let response: unknown;
    try { response = await send(); } catch (error) {
      if (!/ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|socket disconnected|connection (?:closed|refused|reset)|timed? out|timeout/i
        .test(String((error as { code?: unknown })?.code ?? '') + ' ' + String((error as Error)?.message ?? error))) throw error;
      await this.client.close().catch(() => undefined);
      this.client = this.createClient();
      response = await send();
    }
    const install = MeasurementPlanIntentReadResponseSchema.parse(response).data;
    if (install.fence.tenantId !== request.tenantId || install.authorityEventId !== request.authorityEventId)
      throw new Error('Tenancy measurement intent scope mismatch');
    return install;
  }

  async onModuleDestroy() { await this.client.close(); }
}
