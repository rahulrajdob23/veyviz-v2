import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { errorMessage } from '../observability/alerts-log-safety';
import { AlertsCoreModule } from '../modules/alerts-core.module';
import { AlertTaxonomyMaintenanceService } from '../services/alert-taxonomy-maintenance.service';

type CliArgs = {
  tenantId?: string;
  dryRun: boolean;
};

async function main() {
  const logger = new Logger('AlertTaxonomyBackfillCli');
  const args = parseArgs(process.argv.slice(2));
  const app = await NestFactory.createApplicationContext(AlertsCoreModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    const maintenance = app.get(AlertTaxonomyMaintenanceService);
    const result = args.tenantId
      ? await maintenance.backfillTenant(args.tenantId, { dryRun: args.dryRun })
      : await maintenance.backfillAllTenants({ dryRun: args.dryRun });
    logger.log(JSON.stringify(result, null, 2));
  } finally {
    await app.close();
  }
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    dryRun: true,
  };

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
    }
  }

  return args;
}

main().catch((error) => {
  const logger = new Logger('AlertTaxonomyBackfillCli');
  logger.error(`Alert taxonomy backfill failed: ${errorMessage(error)}`);
  process.exitCode = 1;
});
