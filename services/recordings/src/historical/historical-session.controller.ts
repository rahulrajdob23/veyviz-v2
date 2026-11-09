import { BadRequestException, Controller, ForbiddenException, UseFilters } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { HistoricalSessionInternalSchemas, RECORDING_HISTORICAL_COMMANDS } from '@veyviz/contracts/dist/recording-historical-session';
import { requireInternalServiceToken } from '../domains/internal-auth';
import { HttpRpcExceptionFilter } from '../http-rpc-exception.filter';
import { HistoricalSessionService } from './historical-session.service';
import { EnrolledHistoricalSourceAdapter } from './enrolled-historical-source.adapter';

@Controller()
@UseFilters(HttpRpcExceptionFilter)
export class HistoricalSessionController {
  constructor(private readonly sessions: HistoricalSessionService, private readonly sources: EnrolledHistoricalSourceAdapter) {}

  @MessagePattern({ cmd: RECORDING_HISTORICAL_COMMANDS.capability })
  capability(@Payload() input: unknown) {
    const value = this.parse(RECORDING_HISTORICAL_COMMANDS.capability, input);
    return this.sessions.capability(value.principal, value.request);
  }
  @MessagePattern({ cmd: RECORDING_HISTORICAL_COMMANDS.open })
  open(@Payload() input: unknown) {
    const value = this.parse(RECORDING_HISTORICAL_COMMANDS.open, input);
    return this.sessions.open(value.principal, value.request);
  }
  @MessagePattern({ cmd: RECORDING_HISTORICAL_COMMANDS.read })
  read(@Payload() input: unknown) {
    const value = this.parse(RECORDING_HISTORICAL_COMMANDS.read, input);
    return this.sessions.read(value.principal, value.sessionId);
  }
  @MessagePattern({ cmd: RECORDING_HISTORICAL_COMMANDS.control })
  control(@Payload() input: unknown) {
    const value = this.parse(RECORDING_HISTORICAL_COMMANDS.control, input);
    return this.sessions.control(value.principal, value.request);
  }
  @MessagePattern({ cmd: RECORDING_HISTORICAL_COMMANDS.acknowledge })
  acknowledge(@Payload() input: unknown) {
    const value = this.parse(RECORDING_HISTORICAL_COMMANDS.acknowledge, input);
    if (value.acknowledgement.binding.tenantId !== value.tenantId) throw new ForbiddenException('historical source tenant mismatch');
    return this.sessions.acknowledge(value.sourceProof, value.acknowledgement);
  }
  @MessagePattern({ cmd: RECORDING_HISTORICAL_COMMANDS.expire })
  expire(@Payload() input: unknown) {
    const value = this.parse(RECORDING_HISTORICAL_COMMANDS.expire, input);
    return this.sessions.expireTenant(value.tenantId, value.limit);
  }
  @MessagePattern({ cmd: RECORDING_HISTORICAL_COMMANDS.advertise })
  advertise(@Payload() input: unknown) {
    const value = this.parse(RECORDING_HISTORICAL_COMMANDS.advertise, input);
    if (value.capability.binding.tenantId !== value.tenantId) throw new ForbiddenException('historical source tenant mismatch');
    return this.sources.advertise(value.sourceProof, value.capability);
  }
  @MessagePattern({ cmd: RECORDING_HISTORICAL_COMMANDS.commands })
  commands(@Payload() input: unknown) {
    const value = this.parse(RECORDING_HISTORICAL_COMMANDS.commands, input);
    return this.sources.commands(value.tenantId, value.connectorId, value.sourceProof);
  }
  @MessagePattern({ cmd: RECORDING_HISTORICAL_COMMANDS.sources })
  sourcesForCamera(@Payload() input: unknown) {
    const value = this.parse(RECORDING_HISTORICAL_COMMANDS.sources, input);
    return this.sources.discover(value.principal, value.request);
  }
  @MessagePattern({ cmd: RECORDING_HISTORICAL_COMMANDS.verifyTransport })
  verifyTransport(@Payload() input: unknown) {
    const value = this.parse(RECORDING_HISTORICAL_COMMANDS.verifyTransport, input);
    return this.sessions.verifyTransport(value.principal, value.request);
  }

  private parse<K extends keyof typeof HistoricalSessionInternalSchemas>(command: K, input: unknown): ReturnType<(typeof HistoricalSessionInternalSchemas)[K]['parse']> {
    requireInternalServiceToken(input as Parameters<typeof requireInternalServiceToken>[0], 'recordings historical service');
    const result = HistoricalSessionInternalSchemas[command].safeParse(input);
    if (!result.success) throw new BadRequestException('invalid historical session payload');
    const value = result.data;
    if ('principal' in value && value.principal.tenantId !== value.tenantId) throw new ForbiddenException('historical principal tenant mismatch');
    return value as ReturnType<(typeof HistoricalSessionInternalSchemas)[K]['parse']>;
  }
}
