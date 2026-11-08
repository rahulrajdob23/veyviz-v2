import { isDeepStrictEqual } from 'node:util';
import { BadGatewayException, ForbiddenException, Inject, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { defaultIfEmpty, firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import {
  HistoricalCapabilityReplySchema, HistoricalControlRequestSchema, HistoricalOpenRequestSchema,
  HistoricalPrincipalSchema, HistoricalSessionViewSchema, RECORDING_HISTORICAL_COMMANDS,
  HistoricalSourceDiscoveryRequestSchema, HistoricalSourceDiscoveryReplySchema,
  HistoricalTransportVerificationRequestSchema, HistoricalTransportVerificationReplySchema,
  type HistoricalControlGrant, type HistoricalPrincipal,
} from '@veyviz/contracts/dist/recording-historical-session';
import type { RequestUser } from '../../../auth/types';
import { createInternalTcpClient } from '../../../common/internal-tcp-client';
import { withInternalToken } from '../../../common/internal-payload';
import { getPrincipalIds, requireTenant } from '../../../common/request-principal';
import { throwRpcHttpException } from '../../../common/rpc-http-error';

export const HISTORICAL_SESSION_RPC = Symbol('HISTORICAL_SESSION_RPC');
export const HISTORICAL_GRANT_ISSUER = Symbol('HISTORICAL_GRANT_ISSUER');
export interface HistoricalGrantIssuer { issueHistoricalSessionTicket(grant: HistoricalControlGrant): Promise<{ ticket: string; expiresAt: string }> }

@Injectable()
export class HistoricalSessionsService {
  private readonly client: Pick<ClientProxy, 'send'>;
  constructor(@Optional() @Inject(HISTORICAL_SESSION_RPC) client?: Pick<ClientProxy, 'send'>,
    @Optional() @Inject(HISTORICAL_GRANT_ISSUER) private readonly issuer?: HistoricalGrantIssuer) {
    this.client = client ?? createInternalTcpClient({ hostEnvKeys: ['RECORDINGS_SERVICE_HOST', 'RECORDINGS_HOST'], portEnvKeys: ['RECORDINGS_SERVICE_PORT', 'RECORDINGS_PORT'] });
  }

  async capability(tenantId: string, user: RequestUser | undefined, sourceIp: string | undefined, input: unknown) {
    const principal = this.principal(tenantId, user, sourceIp), request = HistoricalOpenRequestSchema.parse(input);
    const result = HistoricalCapabilityReplySchema.parse(await this.send(RECORDING_HISTORICAL_COMMANDS.capability, { tenantId, principal, request }));
    if (result.available && (result.sourceId !== request.sourceId || result.sourceVersion !== request.sourceVersion || result.from !== request.from || result.to !== request.to)) throw new BadGatewayException('historical capability reply binding mismatch');
    return result;
  }
  async sources(tenantId: string, user: RequestUser | undefined, sourceIp: string | undefined, input: unknown) {
    const principal = this.principal(tenantId, user, sourceIp), request = HistoricalSourceDiscoveryRequestSchema.parse(input);
    const result = HistoricalSourceDiscoveryReplySchema.parse(await this.send(RECORDING_HISTORICAL_COMMANDS.sources, { tenantId, principal, request }));
    if (result.sources.some(source => source.cameraResourceId !== request.cameraResourceId || source.from < request.from || source.to > request.to)) throw new BadGatewayException('historical discovery binding mismatch');
    return result;
  }
  async verifyTransport(tenantId: string, user: RequestUser | undefined, sourceIp: string | undefined, sessionId: string, input: unknown) {
    const principal = this.principal(tenantId, user, sourceIp), request = HistoricalTransportVerificationRequestSchema.parse(input);
    if (request.command.sessionId !== sessionId || request.command.subject !== principal.subject || request.command.binding.tenantId !== principal.tenantId) throw new ForbiddenException('historical transport session binding denied');
    const receipt = HistoricalTransportVerificationReplySchema.parse(await this.send(RECORDING_HISTORICAL_COMMANDS.verifyTransport, { tenantId, principal, request }));
    if (receipt.sessionId !== sessionId || receipt.commandId !== request.command.commandId || receipt.revision !== request.command.revision ||
      receipt.route !== request.route || receipt.operation !== request.operation ||
      receipt.frameClock && !isDeepStrictEqual(receipt.frameClock, request.result.frameClock)) throw new BadGatewayException('historical transport proof receipt mismatch');
    return receipt;
  }
  async open(tenantId: string, user: RequestUser | undefined, sourceIp: string | undefined, input: unknown) {
    this.requireIssuer();
    const principal = this.principal(tenantId, user, sourceIp), request = HistoricalOpenRequestSchema.parse(input);
    const result = HistoricalSessionViewSchema.parse(await this.send(RECORDING_HISTORICAL_COMMANDS.open, { tenantId, principal, request }));
    if (result.cameraResourceId !== request.cameraResourceId || result.sourceId !== request.sourceId || result.sourceVersion !== request.sourceVersion || result.from !== request.from || result.to !== request.to) throw new BadGatewayException('historical source reply binding mismatch');
    return this.access(principal, result);
  }
  async read(tenantId: string, user: RequestUser | undefined, sourceIp: string | undefined, sessionId: string) {
    const principal = this.principal(tenantId, user, sourceIp);
    const result = HistoricalSessionViewSchema.parse(await this.send(RECORDING_HISTORICAL_COMMANDS.read, { tenantId, principal, sessionId: z.string().uuid().parse(sessionId) }));
    if (result.sessionId !== sessionId) throw new BadGatewayException('historical session reply mismatch');
    return this.access(principal, result);
  }
  async control(tenantId: string, user: RequestUser | undefined, sourceIp: string | undefined, input: unknown) {
    const principal = this.principal(tenantId, user, sourceIp), request = HistoricalControlRequestSchema.parse(input);
    if (request.action !== 'close') this.requireIssuer();
    const result = HistoricalSessionViewSchema.parse(await this.send(RECORDING_HISTORICAL_COMMANDS.control, { tenantId, principal, request }));
    if (result.sessionId !== request.sessionId) throw new BadGatewayException('historical session reply mismatch');
    if (request.action === 'close' && (!this.issuer || typeof this.issuer.issueHistoricalSessionTicket !== 'function')) {
      const { command: _command, ...view } = result;
      return { ...view, cleanupPending: result.state !== 'closed' };
    }
    return this.access(principal, result);
  }

  private principal(tenantId: string, user: RequestUser | undefined, sourceIp?: string) {
    if (!user?.sub || user.principalType && user.principalType !== 'user' || user.tenantId !== tenantId) throw new ForbiddenException('historical human session required');
    return HistoricalPrincipalSchema.parse({ tenantId: requireTenant(tenantId), subject: user.sub, principalType: 'user', principalIds: getPrincipalIds(user), ...(sourceIp ? { sourceIp } : {}) });
  }
  private async send(command: string, payload: Record<string, unknown>) {
    try {
      const result = await firstValueFrom(this.client.send({ cmd: command }, withInternalToken(payload)).pipe(timeout(2_000), defaultIfEmpty(undefined)));
      if (result === undefined) throw new ServiceUnavailableException('historical recording owner unavailable');
      return result;
    } catch (error) { throwRpcHttpException(error); }
  }
  private requireIssuer() {
    if (!this.issuer || typeof this.issuer.issueHistoricalSessionTicket !== 'function') throw new ServiceUnavailableException('historical assertion signer unavailable');
    return this.issuer;
  }
  private async access(principal: HistoricalPrincipal, result: z.infer<typeof HistoricalSessionViewSchema>) {
    const { command, ...view } = result;
    if (!command) return view;
    if (command.subject !== principal.subject || command.binding.tenantId !== principal.tenantId || command.sessionId !== result.sessionId || command.from !== result.from || command.to !== result.to || command.binding.cameraResourceId !== result.cameraResourceId || command.binding.sourceId !== result.sourceId || command.binding.sourceVersion !== result.sourceVersion) throw new BadGatewayException('historical assertion reply binding mismatch');
    const issued = await this.requireIssuer().issueHistoricalSessionTicket(command);
    return { ...view, command, access: issued, target: { ...command.binding, sessionId: command.sessionId, commandId: command.commandId, revision: command.revision, action: command.action } };
  }
}
