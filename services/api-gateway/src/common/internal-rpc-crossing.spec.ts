import type { ClientProxy } from '@nestjs/microservices';
import { of } from 'rxjs';
import { INTERNAL_COMMAND_SET, INTERNAL_COMMAND_SOURCES } from '@veyviz/contracts/dist/generated/internal-command-catalog';
import { MEASUREMENT_V2_INGEST_COMMANDS } from '@veyviz/contracts/dist/measurement-v2-commands';
import { sendNestTcpInternalRpc } from './internal-rpc-client';

describe('crossing intake through the real internal RPC adapter', () => {
  const command = MEASUREMENT_V2_INGEST_COMMANDS.submitCrossingObservation;

  it('has a generated Analytics handler and Gateway sender, then forwards through the real chassis', async () => {
    expect(INTERNAL_COMMAND_SET.has(command)).toBe(true);
    expect(INTERNAL_COMMAND_SOURCES.find((row) => row.command === command)).toEqual({
      command,
      handlers: ['services/analytics/src/domains/analytics-core/analytics-core.controller.ts'],
      gatewaySenders: ['services/api-gateway/src/api/topology/ai-rule-measurements.service.ts'],
    });
    const receipt = { sourceEventId: 'event-1', status: 'accepted' };
    const send = jest.fn().mockReturnValue(of(receipt));
    const payload = { tenantId: 'tenant-a', publisherId: 'worker-a', body: { sourceEventId: 'event-1' } };
    await expect(sendNestTcpInternalRpc({ send } as unknown as ClientProxy,
      { command, tenantId: 'tenant-a', payload }, { timeoutMs: 1000 })).resolves.toBe(receipt);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ cmd: command }, payload);
  });

  it('rejects a cross-tenant envelope before the transport sees the request', async () => {
    const send = jest.fn().mockReturnValue(of({ status: 'accepted' }));
    await expect(sendNestTcpInternalRpc({ send } as unknown as ClientProxy,
      { command, tenantId: 'tenant-a', payload: { tenantId: 'tenant-b' } }))
      .rejects.toThrow('does not match request tenantId');
    expect(send).not.toHaveBeenCalled();
  });
});
