import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { measurementWorkCanonical } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { MEASUREMENT_PLAN_COMMANDS, MeasurementPlanControlAcceptedReceiptSchema,
  MeasurementPlanControlCurrentRequestSchema, MeasurementPlanControlCurrentResponseSchema,
  MeasurementPlanControlInstallSchema, MeasurementPlanControlReceiptReadResponseSchema,
  type MeasurementPlanControlInstall } from '@veyviz/contracts/dist/measurement-plan-control-v1';
import type { MeasurementPlanControlPort } from './measurement-plan-intent.service';

@Injectable()
export class RpcMeasurementPlanControlPort implements MeasurementPlanControlPort, OnModuleDestroy {
  private client?: ClientProxy;

  private connect() {
    const host = process.env.DEVICE_IDENTITY_SERVICE_HOST?.trim() || 'device-identity-service';
    const port = Number(process.env.DEVICE_IDENTITY_SERVICE_PORT || 7012);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('Invalid Device Identity service port');
    const tls = (process.env.DEVICE_IDENTITY_SERVICE_TLS_ENABLED ?? process.env.INTERNAL_SERVICE_TLS_ENABLED ?? 'true').trim().toLowerCase();
    this.client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host, port,
      tlsOptions: ['false', '0', 'off'].includes(tls) ? undefined : {
        ca: [readFileSync(process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() || '/run/internal-http-pki/internal-http-ca.crt')],
        servername: host, minVersion: 'TLSv1.2', rejectUnauthorized: true,
      } } });
    return this.client;
  }

  private async send(command: string, request: object) {
    const file = process.env.MEASUREMENT_PLAN_CONTROL_TOKEN_FILE?.trim();
    const internalToken = (file ? readFileSync(file, 'utf8') : process.env.MEASUREMENT_PLAN_CONTROL_TOKEN)?.trim();
    if (!internalToken) throw new Error('MEASUREMENT_PLAN_CONTROL_TOKEN is required');
    const payload = { ...request, internalToken };
    const send = () => firstValueFrom((this.client ?? this.connect()).send({ cmd: command }, payload).pipe(timeout(5000)));
    try { return await send(); } catch (error) {
      if (!/ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|socket disconnected|connection (?:closed|refused|reset)|timed? out|timeout/i
        .test(String((error as { code?: unknown })?.code ?? '') + ' ' + String((error as Error)?.message ?? error))) throw error;
      await this.client?.close(); this.client = undefined;
      return send();
    }
  }

  async accept(input: MeasurementPlanControlInstall): Promise<ReturnType<typeof MeasurementPlanControlAcceptedReceiptSchema.parse>> {
    const request = MeasurementPlanControlInstallSchema.parse(input);
    const receipt = MeasurementPlanControlAcceptedReceiptSchema.parse(await this.send(MEASUREMENT_PLAN_COMMANDS.accept, request));
    if (measurementWorkCanonical(receipt.install) !== measurementWorkCanonical(request)) throw new Error('Plan acceptance receipt scope mismatch');
    return receipt;
  }

  async receipt(input: MeasurementPlanControlInstall): Promise<ReturnType<typeof MeasurementPlanControlReceiptReadResponseSchema.parse>> {
    const request = MeasurementPlanControlInstallSchema.parse(input);
    const response = MeasurementPlanControlReceiptReadResponseSchema.parse(await this.send(MEASUREMENT_PLAN_COMMANDS.readAcceptance, request));
    if (response.data && measurementWorkCanonical(response.data.install) !== measurementWorkCanonical(request))
      throw new Error('Plan acceptance receipt scope mismatch');
    return response;
  }

  async current(input: { tenantId: string }): Promise<ReturnType<typeof MeasurementPlanControlCurrentResponseSchema.parse>> {
    const request = MeasurementPlanControlCurrentRequestSchema.parse(input);
    const response = MeasurementPlanControlCurrentResponseSchema.parse(await this.send(MEASUREMENT_PLAN_COMMANDS.current, request));
    if (response.data && response.data.fence.tenantId !== request.tenantId) throw new Error('Plan acknowledgement scope mismatch');
    return response;
  }

  async onModuleDestroy() { await this.client?.close(); }
}
