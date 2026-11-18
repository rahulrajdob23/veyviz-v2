import { Module, NotFoundException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { RECORDING_CATALOG_COMMANDS } from '@veyviz/contracts/dist/recording-catalog';
import { firstValueFrom, timeout } from 'rxjs';
import { RecordingCatalogController } from './recording-catalog.controller';
import { RecordingCatalogService } from './recording-catalog.service';

const read = jest.fn();
const events = jest.fn();
@Module({
  controllers: [RecordingCatalogController],
  providers: [{ provide: RecordingCatalogService, useValue: { read, events } }],
})
class RecordingCatalogRpcTestModule {}

it('preserves the scoped catalog refusal across the hybrid TCP listener', async () => {
  const app = await NestFactory.create(RecordingCatalogRpcTestModule, { logger: false });
  const options = { host: '127.0.0.1', port: 37029 };
  app.connectMicroservice({ transport: Transport.TCP, options });
  const client = ClientProxyFactory.create({ transport: Transport.TCP, options });
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  const previousTokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const internalToken = 'catalog-rpc-test-token';
  process.env.INTERNAL_SERVICE_TOKEN = internalToken;
  delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const source = {
    tenantId: 'tenant-a', internalToken, owner: 'alerts', sourceId: 'stored-alert',
    authority: { principalId: 'human', recordingCameraIds: [], alertCameraIds: ['camera-a'], exportCameraIds: [], deleteCameraIds: [] },
  };
  const call = (cmd: string, payload: unknown) =>
    firstValueFrom(client.send({ cmd }, payload).pipe(timeout(2000)));
  try {
    await app.startAllMicroservices();
    await expect(call(RECORDING_CATALOG_COMMANDS.read, { ...source, internalToken: 'wrong' }))
      .rejects.toMatchObject({ statusCode: 403 });
    expect(read).not.toHaveBeenCalled();

    read.mockRejectedValueOnce(new NotFoundException('Catalog source not found'));
    events.mockRejectedValueOnce(new NotFoundException('Catalog source not found'));
    await expect(call(RECORDING_CATALOG_COMMANDS.read, source))
      .rejects.toMatchObject({ statusCode: 404, message: 'Catalog source not found' });
    await expect(call(RECORDING_CATALOG_COMMANDS.events, { ...source, query: { limit: 10 } }))
      .rejects.toMatchObject({ statusCode: 404, message: 'Catalog source not found' });

    read.mockRejectedValueOnce(new Error('private upstream failure'));
    await expect(call(RECORDING_CATALOG_COMMANDS.read, source))
      .rejects.toEqual({ status: 'error', message: 'Internal server error' });
  } finally {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    if (previousTokenFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousTokenFile;
    await Promise.resolve(client.close());
    await app.close();
  }
});
