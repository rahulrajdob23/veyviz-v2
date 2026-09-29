import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { errorMessage } from '../observability/alerts-log-safety';
import { AlertIncidentBackfillModule } from './alert-incident-backfill.module';
import { AppService } from '../app.service';

type CliArgs = {
  tenantId?: string;
  dryRun: boolean;
  batchSize: number;
};

async function main() {
  const logger = new Logger('AlertIncidentBackfillCli');
  const args = parseArgs(process.argv.slice(2));
  if (!args.tenantId) {
    throw new Error('Usage: incidents:backfill --tenant=<tenant-id> [--apply]');
  }

  const app = await NestFactory.createApplicationContext(
    AlertIncidentBackfillModule,
    {
      logger: ['error', 'warn', 'log'],
    },
  );
  try {
    const service = app.get(AppService);
    const result = await service.backfillIncidentReadModel(args.tenantId, {
      dryRun: args.dryRun,
      batchSize: args.batchSize,
    });
    logger.log(JSON.stringify(result, null, 2));
  } finally {
    await app.close();
  }
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { dryRun: true, batchSize: 250 };
  for (const raw of argv) {
    const token = raw.trim();
    if (!token) continue;
    if (token === '--apply') {
      args.dryRun = false;
      continue;
    }
    if (token === '--dry-run') {
      args.dryRun = true;
      continue;
    }
    const [flag, value] = token.split('=', 2);
    if (flag === '--tenant' || flag === '--tenantId') {
      args.tenantId = value?.trim() || args.tenantId;
    } else if (flag === '--batch-size') {
      const batchSize = Number(value);
      if (Number.isInteger(batchSize) && batchSize > 0) {
        args.batchSize = batchSize;
      }
    }
  }
  return args;
}

main().catch((error) => {
  const logger = new Logger('AlertIncidentBackfillCli');
  logger.error(`Alert incident backfill failed: ${errorMessage(error)}`);
  process.exitCode = 1;
});
