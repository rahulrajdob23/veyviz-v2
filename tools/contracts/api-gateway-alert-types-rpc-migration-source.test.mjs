import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

async function readRepoFile(filePath) {
  return await readFile(filePath, 'utf8');
}

function extractSharedRpcMethod(source) {
  const match = source.match(
    /private async sendAlertTypesRpc<TResponse>\([\s\S]*?\r?\n  \}\r?\n\r?\n  private timeoutPolicy/,
  );
  assert.ok(match, 'AlertTypesService shared RPC method block not found');
  return match[0];
}

test('AlertTypesService alert-types methods are migrated through the internal RPC adapter', async () => {
  const source = await readRepoFile(
    'services/api-gateway/src/services/alert-types.service.ts',
  );
  const sharedRpcMethod = extractSharedRpcMethod(source);

  assert.match(
    source,
    /import\s+\{\s*sendNestTcpInternalRpc\s*\}\s+from\s+['"]\.\.\/common\/internal-rpc-client['"]/,
  );
  assert.match(
    source,
    /import\s+type\s+\{\s*AlertTaxonomyEntry\s*\}\s+from\s+['"]@veyviz\/shared['"]/,
  );
  assert.match(source, /CircuitBreaker/);
  assert.match(source, /toRpcErrorEnvelope/);
  assert.match(source, /timeoutPolicy/);

  assert.match(
    source,
    /async list\(\s*tenantId: string,\s*options\?: AlertTypesGatewayOptions,\s*\): Promise<AlertTaxonomyEntry\[\]>/,
  );
  for (const command of [
    'alert-types.list',
    'alert-types.create',
    'alert-types.load-defaults',
    'alert-types.update',
    'alert-types.delete',
  ]) {
    assert.match(source, new RegExp(command.replace('.', '\\.')));
  }
  assert.match(
    sharedRpcMethod,
    /const client = this\.createAlertsClient\(\);/,
  );
  assert.match(
    sharedRpcMethod,
    /sendNestTcpInternalRpc<TResponse>\(\s*client,\s*\{/,
  );
  assert.match(sharedRpcMethod, /command/);
  assert.match(sharedRpcMethod, /tenantId/);
  assert.match(sharedRpcMethod, /payload/);
  assert.match(sharedRpcMethod, /trace/);
  assert.match(sharedRpcMethod, /finally\s*\{\s*await Promise\.resolve\(client\.close\?\.\(\)\)/);
  assert.doesNotMatch(source, /firstValueFrom/);
  assert.doesNotMatch(source, /\.send\(/);
});

test('AlertTypesService alert-types migration does not mention external machine-ingest surfaces', async () => {
  const source = await readRepoFile(
    'services/api-gateway/src/services/alert-types.service.ts',
  );
  const sharedRpcMethod = extractSharedRpcMethod(source);

  assert.doesNotMatch(sharedRpcMethod, /ingest-api/);
  assert.doesNotMatch(sharedRpcMethod, /ingest-bootstrap/);
  assert.doesNotMatch(sharedRpcMethod, /connector-api/);
  assert.doesNotMatch(sharedRpcMethod, /connector-bootstrap/);
  assert.doesNotMatch(sharedRpcMethod, /analytics:perimeter/);
  assert.doesNotMatch(sharedRpcMethod, /analytics:footfall/);
  assert.doesNotMatch(sharedRpcMethod, /analytics:lnpr/);
});
