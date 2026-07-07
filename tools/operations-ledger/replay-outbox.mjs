#!/usr/bin/env node
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const analyticsRequire = createRequire(
  new URL('../../services/analytics/package.json', import.meta.url),
);
const { ClientProxyFactory, Transport } = analyticsRequire('@nestjs/microservices');
const { firstValueFrom } = analyticsRequire('rxjs');

function parseArgs(argv) {
  const options = {
    host: process.env.ANALYTICS_SERVICE_HOST || process.env.ANALYTICS_HOST || '127.0.0.1',
    port: Number(process.env.ANALYTICS_SERVICE_PORT || process.env.ANALYTICS_PORT || 7001),
    tokenEnv: 'INTERNAL_SERVICE_TOKEN',
    tokenFileEnv: 'INTERNAL_SERVICE_TOKEN_FILE',
    eventIds: [],
    includeDeadLettered: false,
  };

  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--tenant') options.tenantId = argv[++index];
    else if (arg === '--host') options.host = argv[++index];
    else if (arg === '--port') options.port = Number(argv[++index]);
    else if (arg === '--limit') options.limit = Number(argv[++index]);
    else if (arg === '--event-id') options.eventIds.push(argv[++index]);
    else if (arg === '--include-dead-lettered') options.includeDeadLettered = true;
    else if (arg === '--token-env') options.tokenEnv = argv[++index];
    else if (arg === '--token-file-env') options.tokenFileEnv = argv[++index];
    else if (arg === '--help') options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

function usage() {
  return [
    'Usage: node tools/operations-ledger/replay-outbox.mjs --tenant <tenantId> [options]',
    '',
    'Options:',
    '  --limit <n>                  Replay up to n due outbox rows.',
    '  --event-id <id>              Replay a specific event id; repeatable.',
    '  --include-dead-lettered      Include dead-lettered rows for an approved retry.',
    '  --host <host>                Analytics TCP host. Defaults to ANALYTICS_SERVICE_HOST or 127.0.0.1.',
    '  --port <port>                Analytics TCP port. Defaults to ANALYTICS_SERVICE_PORT or 7001.',
    '  --token-env <name>           Env var containing the internal token.',
    '  --token-file-env <name>      Env var containing a file path with the internal token.',
  ].join('\n');
}

function readInternalToken(options) {
  const filePath = process.env[options.tokenFileEnv]?.trim();
  if (filePath) {
    const token = readFileSync(filePath, 'utf8').trim();
    if (token) return token;
  }
  const token = process.env[options.tokenEnv]?.trim();
  if (token) return token;
  throw new Error(`${options.tokenEnv} or ${options.tokenFileEnv} is required`);
}

async function main() {
  const options = parseArgs(process.argv);
  if (options.help) {
    console.log(usage());
    return;
  }
  if (!options.tenantId?.trim()) {
    throw new Error('--tenant is required');
  }
  if (!Number.isFinite(options.port) || options.port <= 0) {
    throw new Error('--port must be a positive number');
  }

  const client = ClientProxyFactory.create({
    transport: Transport.TCP,
    options: {
      host: options.host,
      port: options.port,
    },
  });

  try {
    await client.connect();
    const result = await firstValueFrom(
      client.send(
        { cmd: 'analytics.operations_ledger_outbox.replay' },
        {
          tenantId: options.tenantId.trim(),
          internalToken: readInternalToken(options),
          limit: options.limit,
          eventIds: options.eventIds,
          includeDeadLettered: options.includeDeadLettered,
        },
      ),
    );
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
