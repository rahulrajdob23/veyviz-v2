import {
  BadRequestException,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { firstValueFrom, timeout } from 'rxjs';
import type { Request } from 'express';
import { ALERTS_OBJECT_INTERNAL_COMMANDS } from '@veyviz/contracts';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { withContractPayload } from '../../common/internal-payload';

@Controller('api/alerts/meta-webhook')
export class MetaWebhookController {
  private readonly client = createInternalTcpClient({
    hostEnvKeys: ['ALERTS_SERVICE_HOST'],
    portEnvKeys: ['ALERTS_SERVICE_PORT'],
    defaultHost: 'alerts-service',
  });
  onModuleDestroy() {
    this.client.close();
  }

  @Get()
  @Header('Content-Type', 'text/plain')
  async verify(@Query() query: Record<string, unknown>) {
    const response = await firstValueFrom(
      this.client
        .send<{
          challenge: string;
        }>(
          { cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.metaWebhookVerify },
          withContractPayload(
            ALERTS_OBJECT_INTERNAL_COMMANDS.metaWebhookVerify,
            {
              mode: query['hub.mode'],
              token: query['hub.verify_token'],
              challenge: query['hub.challenge'],
            },
          ),
        )
        .pipe(timeout(10_000)),
    );
    return response.challenge;
  }

  @Post()
  @HttpCode(200)
  ingest(@Req() req: Request) {
    const signature = req.headers['x-hub-signature-256'];
    if (
      !Buffer.isBuffer(req.body) ||
      !req.body.length ||
      req.body.length > 64 * 1024 ||
      typeof signature !== 'string' ||
      signature.length > 80
    )
      throw new BadRequestException(
        'Meta webhook requires a bounded raw JSON body and signature',
      );
    return firstValueFrom(
      this.client
        .send(
          { cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.metaWebhookIngest },
          withContractPayload(
            ALERTS_OBJECT_INTERNAL_COMMANDS.metaWebhookIngest,
            {
              rawBodyBase64: req.body.toString('base64'),
              signature,
            },
          ),
        )
        .pipe(timeout(10_000)),
    );
  }
}
