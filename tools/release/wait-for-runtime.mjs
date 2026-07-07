#!/usr/bin/env node

import dns from 'node:dns';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = process.env.NODE_TLS_REJECT_UNAUTHORIZED || '1';

if (process.platform === 'win32') {
  dns.setDefaultResultOrder('ipv4first');
}

function parseArgs(argv) {
  const parsed = {
    name: 'runtime-check',
    url: '',
    timeoutMs: 180_000,
    intervalMs: 2_000,
    expectedStatuses: [200],
    insecure: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--name' && argv[index + 1]) {
      parsed.name = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--url' && argv[index + 1]) {
      parsed.url = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--timeout-ms' && argv[index + 1]) {
      parsed.timeoutMs = Number(argv[index + 1]) || parsed.timeoutMs;
      index += 1;
      continue;
    }
    if (arg === '--interval-ms' && argv[index + 1]) {
      parsed.intervalMs = Number(argv[index + 1]) || parsed.intervalMs;
      index += 1;
      continue;
    }
    if (arg === '--expect' && argv[index + 1]) {
      const status = Number(argv[index + 1]);
      if (Number.isFinite(status)) {
        parsed.expectedStatuses.push(status);
      }
      index += 1;
      continue;
    }
    if (arg === '--insecure') {
      parsed.insecure = true;
    }
  }

  parsed.expectedStatuses = Array.from(new Set(parsed.expectedStatuses));
  if (!parsed.url) {
    throw new Error('missing required --url argument');
  }
  return parsed;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForEndpoint(options) {
  const startMs = Date.now();
  let lastError = '';
  let lastStatus = 0;

  while (Date.now() - startMs <= options.timeoutMs) {
    try {
      const response = await fetch(options.url, { method: 'GET' });
      lastStatus = response.status;
      if (options.expectedStatuses.includes(response.status)) {
        const elapsed = Date.now() - startMs;
        console.log(
          `PASS ${options.name} status=${response.status} elapsedMs=${elapsed} url=${options.url}`,
        );
        return;
      }
      lastError = `status=${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }

    await sleep(options.intervalMs);
  }

  throw new Error(
    `timeout waiting for ${options.name}; url=${options.url}; expected=${options.expectedStatuses.join(
      ',',
    )}; lastStatus=${lastStatus || 'none'}; lastError=${lastError || 'none'}`,
  );
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.insecure) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  }
  await waitForEndpoint(options);
}

main().catch((error) => {
  console.error(`wait-for-runtime FAILED: ${error.message}`);
  process.exit(1);
});
