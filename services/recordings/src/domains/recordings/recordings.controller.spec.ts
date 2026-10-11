import { Module, NotFoundException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { HttpRpcExceptionFilter } from '../../http-rpc-exception.filter';
import { RecordingsDomainController } from './recordings.controller';
import { RecordingsDomainService } from './recordings.service';

const get = jest.fn();
@Module({
  controllers: [RecordingsDomainController],
  providers: [{ provide: RecordingsDomainService, useValue: { get } }],
})
class RecordingRpcTestModule {}

it('preserves owner not-found errors across the hybrid TCP listener', async () => {
  const app = await NestFactory.create(RecordingRpcTestModule, { logger: false });
  const rpc = app.connectMicroservice({ transport: Transport.TCP,
    options: { host: '127.0.0.1', port: 37009 } });
  rpc.useGlobalFilters(new HttpRpcExceptionFilter());
  const client = ClientProxyFactory.create({ transport: Transport.TCP,
    options: { host: '127.0.0.1', port: 37009 } });
  try {
    await app.startAllMicroservices();
    get.mockRejectedValueOnce(new NotFoundException('Recording recording-a not found'));
    await expect(firstValueFrom(client.send({ cmd: 'recordings.get' },
      { tenantId: 'tenant-a', id: 'recording-a' }).pipe(timeout(2000))))
      .rejects.toMatchObject({ statusCode: 404, message: 'Recording recording-a not found' });
    get.mockRejectedValueOnce(new Error('private storage failure'));
    await expect(firstValueFrom(client.send({ cmd: 'recordings.get' },
      { tenantId: 'tenant-a', id: 'recording-a' }).pipe(timeout(2000))))
      .rejects.toEqual({ status: 'error', message: 'Internal server error' });
  } finally {
    await Promise.resolve(client.close());
    await app.close();
  }
});
