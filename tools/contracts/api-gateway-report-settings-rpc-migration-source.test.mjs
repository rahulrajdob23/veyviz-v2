import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

async function readRepoFile(filePath) {
  return await readFile(filePath, 'utf8');
}

function extractGetSettingsMethod(source) {
  const match = source.match(
    /async getSettings\(tenantId: string\): Promise<ReportSettingsPayload> \{[\s\S]*?\r?\n  \}\r?\n\r?\n  async setSettings/,
  );
  assert.ok(match, 'ReportSettingsService.getSettings method block not found');
  return match[0];
}

test('ReportSettingsService.getSettings is migrated through internal RPC adapter with typed response', async () => {
  const source = await readRepoFile(
    'services/api-gateway/src/services/report-settings.service.ts',
  );
  const method = extractGetSettingsMethod(source);

  assert.match(
    source,
    /import\s+\{\s*sendNestTcpInternalRpc\s*\}\s+from\s+['"]\.\.\/common\/internal-rpc-client['"]/,
  );

  assert.match(
    method,
    /async getSettings\(tenantId: string\): Promise<ReportSettingsPayload>/,
  );
  assert.match(
    method,
    /const resolvedTenantId = this\.requireTenant\(tenantId\)/,
  );
  assert.match(
    method,
    /const payload: InternalMessage = this\.withInternalToken\(\{/,
  );
  assert.match(method, /tenantId:\s*resolvedTenantId/);
  assert.match(
    method,
    /sendNestTcpInternalRpc<ReportSettingsPayload>\(this\.alertsClient,\s*\{/,
  );
  assert.match(
    method,
    /command:\s*['"]report-settings\.getEmails['"]/,
  );
  assert.match(method, /tenantId:\s*resolvedTenantId/);
  assert.match(method, /payload/);
  assert.doesNotMatch(method, /firstValueFrom/);
  assert.doesNotMatch(method, /\.send\(/);
});

test('ReportSettingsService.setSettings remains direct send in Phase 2D', async () => {
  const source = await readRepoFile(
    'services/api-gateway/src/services/report-settings.service.ts',
  );

  assert.match(source, /cmd:\s*['"]report-settings\.setEmails['"]/);
  assert.match(
    source,
    /firstValueFrom\(\s*this\.alertsClient\.send\(\s*\{\s*cmd:\s*['"]report-settings\.setEmails['"]/s,
  );
});

test('ReportSettingsService.getSettings migration does not mention external machine-ingest surfaces', async () => {
  const source = await readRepoFile(
    'services/api-gateway/src/services/report-settings.service.ts',
  );
  const method = extractGetSettingsMethod(source);

  assert.doesNotMatch(method, /ingest-api/);
  assert.doesNotMatch(method, /ingest-bootstrap/);
  assert.doesNotMatch(method, /connector-api/);
  assert.doesNotMatch(method, /connector-bootstrap/);
  assert.doesNotMatch(method, /analytics:perimeter/);
  assert.doesNotMatch(method, /analytics:footfall/);
  assert.doesNotMatch(method, /analytics:lnpr/);
});
