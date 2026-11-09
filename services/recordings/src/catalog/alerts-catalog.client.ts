import { Injectable } from '@nestjs/common';
import { firstValueFrom, timeout } from 'rxjs';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { CatalogSourcePageSchema, CatalogAlertReadResponseSchema, CatalogAlertEventsResponseSchema, RECORDING_CATALOG_COMMANDS } from '@veyviz/contracts/dist/recording-catalog';

@Injectable()
export class AlertsCatalogClient {
  private async send<T>(command: string, body: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
    // Owner-specific credential: never substitute the Recordings receiver token.
    const file = process.env.ALERTS_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = file ? readFileSync(file, 'utf8').trim() : process.env.ALERTS_INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) throw new Error('ALERTS_INTERNAL_SERVICE_TOKEN is required for catalog composition');
    const client = createInternalTcpClient({ hostEnvKeys: ['ALERTS_SERVICE_HOST', 'ALERTS_HOST'], portEnvKeys: ['ALERTS_SERVICE_PORT', 'ALERTS_PORT'] });
    try {
      return schema.parse(await firstValueFrom(client.send({ cmd: command }, { ...body, internalToken }).pipe(timeout(10_000))));
    } finally { await Promise.resolve(client.close()).catch(() => undefined); }
  }
  clips(body: Record<string, unknown>) { return this.send(RECORDING_CATALOG_COMMANDS.alertClips, body, CatalogSourcePageSchema); }
  read(body: Record<string, unknown>) { return this.send(RECORDING_CATALOG_COMMANDS.alertRead, body, CatalogAlertReadResponseSchema); }
  events(body: Record<string, unknown>) { return this.send(RECORDING_CATALOG_COMMANDS.alertEvents, body, CatalogAlertEventsResponseSchema); }
}
