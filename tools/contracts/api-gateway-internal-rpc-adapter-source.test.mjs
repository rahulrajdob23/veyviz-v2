import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

async function readRepoFile(filePath) {
  return await readFile(filePath, 'utf8');
}

test('api gateway internal RPC adapter is present and delegates to the generic chassis', async () => {
  const source = await readRepoFile(
    'services/api-gateway/src/common/internal-rpc-client.ts',
  );

  assert.match(source, /executeInternalRpc/);
  assert.match(source, /createNestTcpInternalRpcTransport/);
  assert.match(source, /sendNestTcpInternalRpc/);
  assert.match(source, /ClientProxy/);
  assert.match(source, /firstValueFrom/);
  assert.match(source, /client\.send<TResponse,\s*unknown>/);
  assert.match(source, /\{\s*cmd:\s*request\.command\s*\}/);
});

test('api gateway internal RPC adapter enforces tenant consistency', async () => {
  const source = await readRepoFile(
    'services/api-gateway/src/common/internal-rpc-client.ts',
  );

  assert.match(source, /assertInternalRpcTenantConsistency/);
  assert.match(source, /tenantId is required for internal RPC calls/);
  assert.match(source, /payloadTenantId/);
  assert.match(source, /does not match request tenantId/);
  assert.doesNotMatch(source, /tenantId\s*\|\|\s*['"`]default['"`]/);
  assert.doesNotMatch(source, /tenantId\s*\?\?\s*['"`]default['"`]/);
});

test('api gateway internal RPC adapter does not mention external AI or connector routes', async () => {
  const source = await readRepoFile(
    'services/api-gateway/src/common/internal-rpc-client.ts',
  );

  assert.doesNotMatch(source, /ingest-api/);
  assert.doesNotMatch(source, /ingest-bootstrap/);
  assert.doesNotMatch(source, /connector-api/);
  assert.doesNotMatch(source, /connector-bootstrap/);
  assert.doesNotMatch(source, /analytics:perimeter/);
  assert.doesNotMatch(source, /analytics:footfall/);
  assert.doesNotMatch(source, /analytics:lnpr/);
});
