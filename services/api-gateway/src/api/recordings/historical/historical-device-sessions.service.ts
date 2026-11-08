import { BadGatewayException, ForbiddenException, Inject, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import { HistoricalControlGrantSchema, HistoricalReaderAcknowledgementSchema, HistoricalSourceCapabilitySchema, RECORDING_HISTORICAL_COMMANDS } from '@veyviz/contracts/dist/recording-historical-session';
import type { RequestUser } from '../../../auth/types';
import { createInternalTcpClient } from '../../../common/internal-tcp-client';
import { withInternalToken } from '../../../common/internal-payload';
import { throwRpcHttpException } from '../../../common/rpc-http-error';
import { HISTORICAL_GRANT_ISSUER, HISTORICAL_SESSION_RPC, type HistoricalGrantIssuer } from './historical-sessions.service';

const proof = z.string().min(1).max(16384);
const capabilityInput = z.object({ document: HistoricalSourceCapabilitySchema, proof }).strict();
const ackInput = z.object({ document: HistoricalReaderAcknowledgementSchema, proof }).strict();

@Injectable()
export class HistoricalDeviceSessionsService {
  private readonly client: Pick<ClientProxy, 'send'>;
  constructor(@Optional() @Inject(HISTORICAL_SESSION_RPC) client?: Pick<ClientProxy, 'send'>,
    @Optional() @Inject(HISTORICAL_GRANT_ISSUER) private readonly issuer?: HistoricalGrantIssuer) {
    this.client = client ?? createInternalTcpClient({ hostEnvKeys: ['RECORDINGS_SERVICE_HOST', 'RECORDINGS_HOST'], portEnvKeys: ['RECORDINGS_SERVICE_PORT', 'RECORDINGS_PORT'] });
  }

  advertise(user: RequestUser | undefined, input: unknown) {
    const actor = this.device(user), value = capabilityInput.parse(input);
    if (value.document.binding.tenantId !== actor.tenantId || value.document.binding.connectorId !== actor.sub) throw new ForbiddenException('historical device source binding denied');
    return this.send(RECORDING_HISTORICAL_COMMANDS.advertise, { tenantId: actor.tenantId, capability: value.document, sourceProof: value.proof });
  }

  acknowledge(user: RequestUser | undefined, input: unknown) {
    const actor = this.device(user), value = ackInput.parse(input);
    if (value.document.binding.tenantId !== actor.tenantId || value.document.binding.connectorId !== actor.sub) throw new ForbiddenException('historical device acknowledgement binding denied');
    return this.send(RECORDING_HISTORICAL_COMMANDS.acknowledge, { tenantId: actor.tenantId, acknowledgement: value.document, sourceProof: value.proof });
  }

  async commands(user: RequestUser | undefined, sourceProof: unknown) {
    const actor = this.device(user);
    if (!this.issuer) throw new ServiceUnavailableException('historical assertion signer unavailable');
    const reply = z.object({ data: z.array(HistoricalControlGrantSchema).max(32) }).strict().parse(await this.send(RECORDING_HISTORICAL_COMMANDS.commands,
      { tenantId: actor.tenantId, connectorId: actor.sub, sourceProof: proof.parse(sourceProof) }));
    const data = [];
    for (const command of reply.data) {
      if (command.binding.tenantId !== actor.tenantId || command.binding.connectorId !== actor.sub) throw new BadGatewayException('historical command connector binding mismatch');
      data.push({ command, access: await this.issuer.issueHistoricalSessionTicket(command) });
    }
    return { data };
  }

  private device(user: RequestUser | undefined) {
    if (!user?.sub || !user.tenantId || user.principalType !== 'device') throw new ForbiddenException('historical enrolled device required');
    return user as RequestUser & { sub: string; tenantId: string };
  }
  private async send(command: string, payload: Record<string, unknown>) {
    try { return await firstValueFrom(this.client.send({ cmd: command }, withInternalToken(payload)).pipe(timeout(2_000))); }
    catch (error) { throwRpcHttpException(error); }
  }
}
