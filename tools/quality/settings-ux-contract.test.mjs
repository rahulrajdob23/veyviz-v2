import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('Settings links own service-client and Redis publisher setup surfaces', () => {
  const source = fs.readFileSync('apps/web/app/[locale]/settings/page.tsx', 'utf8');

  assert.match(source, /\/settings\/service-clients/);
  assert.match(source, /\/settings\/redis-publishers/);
  assert.doesNotMatch(source, /href=\{'\/setup\/service-clients'/);
  assert.doesNotMatch(source, /href=\{'\/setup\/redis-publishers'/);
});

test('service-client detail screens include Settings back navigation', () => {
  const source = fs.readFileSync(
    'apps/web/components/service-clients/service-client-ops.tsx',
    'utf8',
  );
  const messages = JSON.parse(fs.readFileSync('apps/web/i18n/messages/en.json', 'utf8'));

  assert.match(source, /t\('detail\.backToList'\)/);
  assert.equal(messages.settings.serviceClients.detail.backToList, 'Back to service clients');
  assert.match(source, /\/settings\/service-clients/);
});

test('alert taxonomy dialog does not render a duplicate custom close button', () => {
  const source = fs.readFileSync('apps/web/app/[locale]/settings/page.tsx', 'utf8');

  assert.match(source, /DialogContent[\s\S]*showCloseButton/);
  assert.doesNotMatch(source, /t\('manager\.close'\)/);
});

test('alert taxonomy delete confirmation stays inside the Settings dialog', () => {
  const source = fs.readFileSync('apps/web/app/[locale]/settings/page.tsx', 'utf8');

  assert.doesNotMatch(source, /window\.confirm/);
  assert.match(source, /deleteConfirmTitle/);
  assert.match(source, /deleteConfirmDescription/);
  assert.match(source, /DialogTitle>\{t\('manager\.deleteConfirmTitle'\)\}/);
});

test('alert taxonomy custom cards expose direct delete actions', () => {
  const source = fs.readFileSync('apps/web/app/[locale]/settings/page.tsx', 'utf8');
  const messages = fs.readFileSync('apps/web/i18n/messages/settings.ts', 'utf8');

  assert.match(source, /Trash2/);
  assert.match(source, /isCustomAlertType\(row\)/);
  assert.match(source, /title=\{t\('manager\.deleteCardAction'\)\}/);
  assert.match(source, /aria-label=\{t\('manager\.deleteCardAction'\)\}/);
  assert.match(source, /event\.stopPropagation\(\)/);
  assert.match(messages, /deleteCardAction: 'Delete custom alert type'/);
});

test('notification routing uses tenant backend settings instead of browser storage', () => {
  const source = fs.readFileSync('apps/web/app/[locale]/settings/page.tsx', 'utf8');
  const route = fs.readFileSync(
    'apps/web/app/web-api/alerts/notification-routing/route.ts',
    'utf8',
  );

  assert.match(source, /\/web-api\/alerts\/notification-routing/);
  assert.doesNotMatch(source, /veyviz-notification-recipients/);
  assert.match(route, /\/api\/alerts\/notification-routing/);
  assert.match(route, /guardMutationRequest/);
});

test('Settings service-client surface exposes compact webhook provider policy status', () => {
  const source = fs.readFileSync(
    'apps/web/components/service-clients/service-client-ops.tsx',
    'utf8',
  );
  const route = fs.readFileSync(
    'apps/web/app/web-api/integrations/webhook-policy/route.ts',
    'utf8',
  );
  const messages = JSON.parse(fs.readFileSync('apps/web/i18n/messages/en.json', 'utf8'));
  const copy = messages.settings.serviceClients;

  assert.match(source, /\/web-api\/integrations\/webhook-policy/);
  assert.match(source, /t\('policy\.title'\)/);
  assert.match(source, /t\('policy\.allowedBases'\)/);
  assert.match(source, /t\('states\.needsConfiguration'\)/);
  assert.match(source, /t\('policy\.forensicsProcessor'\)/);
  assert.match(source, /t\('policy\.callbackAddress'\)/);
  assert.equal(copy.policy.title, 'Webhook policy');
  assert.equal(copy.policy.allowedBases, 'Allowed bases');
  assert.equal(copy.policy.forensicsProcessor, 'Forensics processor');
  assert.equal(copy.policy.callbackAddress, 'Address Veyviz listens on');
  assert.equal(
    JSON.parse(fs.readFileSync('apps/web/i18n/messages/ar.json', 'utf8')).settings.serviceClients
      .policy.callbackAddress,
    'العنوان الذي يستقبل عليه Veyviz',
  );
  assert.match(source, /<WebhookPolicyCard policy=\{webhookPolicy\} compact \/>/);
  assert.match(route, /integrations\/webhook-policy/);
});

test('service-client detail surface owns watchlist, topology, and forensics configuration', () => {
  const source = fs.readFileSync(
    'apps/web/components/service-clients/service-client-ops.tsx',
    'utf8',
  );
  const messages = JSON.parse(fs.readFileSync('apps/web/i18n/messages/en.json', 'utf8'));
  const copy = messages.settings.serviceClients;

  assert.match(
    source,
    /requestJson<unknown>\(`\/web-api\/service-clients\/\$\{clientId\}\/watchlist-sync`\)/,
  );
  assert.match(
    source,
    /requestJson<unknown>\(`\/web-api\/service-clients\/\$\{clientId\}\/topology-sync`\)/,
  );
  assert.match(
    source,
    /requestJson<unknown>\(`\/web-api\/service-clients\/\$\{clientId\}\/forensics-processor`\)/,
  );
  assert.match(
    source,
    /`\/web-api\/service-clients\/\$\{currentClient\.clientId\}\/watchlist-sync`/,
  );
  assert.match(
    source,
    /`\/web-api\/service-clients\/\$\{currentClient\.clientId\}\/topology-sync`/,
  );
  assert.match(
    source,
    /`\/web-api\/service-clients\/\$\{currentClient\.clientId\}\/forensics-processor`/,
  );
  assert.match(source, /title=\{t\('webhooks\.topologyTitle'\)\}/);
  assert.match(source, /title=\{t\('webhooks\.watchlistTitle'\)\}/);
  assert.match(source, /title=\{t\('webhooks\.forensicsTitle'\)\}/);
  assert.match(source, /t\('webhooks\.processorEndpointUrl'\)/);
  assert.match(source, /t\('webhooks\.exactWebhookUrl'\)/);
  assert.match(source, /t\('webhooks\.allowedBase'\)/);
  assert.match(source, /t\('webhooks\.subscribedEvents'\)/);
  assert.match(source, /t\('webhooks\.replayWindowMinutes'\)/);
  assert.match(source, /t\('actions\.testDelivery'\)/);
  assert.match(source, /t\('webhooks\.platformManagedSigning'\)/);
  assert.match(source, /domain === 'forensics'[\s\S]*t\('webhooks\.signingSecretReference'\)/);
  assert.doesNotMatch(source, /veyviz\/\$\{domain\}\/webhook-secret/);
  assert.match(source, /t\('webhooks\.veyvizCallbackEndpoint'\)/);
  assert.equal(copy.webhooks.topologyTitle, '1. Topology sync');
  assert.equal(copy.webhooks.watchlistTitle, '2. Watchlist sync');
  assert.equal(copy.webhooks.forensicsTitle, '3. Forensics');
  assert.equal(copy.webhooks.processorEndpointUrl, 'Processor endpoint URL');
  assert.equal(copy.webhooks.exactWebhookUrl, 'Exact webhook URL');
  assert.equal(copy.webhooks.allowedBase, 'Allowed base');
  assert.equal(copy.webhooks.subscribedEvents, 'Subscribed events');
  assert.equal(copy.webhooks.replayWindowMinutes, 'Replay window minutes');
  assert.equal(copy.actions.testDelivery, 'Test delivery');
  assert.equal(
    copy.webhooks.platformManagedSigning,
    'Webhook signing is managed by Veyviz platform.',
  );
  assert.equal(copy.webhooks.veyvizCallbackEndpoint, 'Veyviz callback endpoint (read-only)');
});

test('service-client sync BFF routes proxy GET and PUT to tenant backend APIs', () => {
  const watchlistRoute = fs.readFileSync(
    'apps/web/app/web-api/service-clients/[clientId]/watchlist-sync/route.ts',
    'utf8',
  );
  const topologyRoute = fs.readFileSync(
    'apps/web/app/web-api/service-clients/[clientId]/topology-sync/route.ts',
    'utf8',
  );
  const forensicsRoute = fs.readFileSync(
    'apps/web/app/web-api/service-clients/[clientId]/forensics-processor/route.ts',
    'utf8',
  );
  const forensicsAiRoute = fs.readFileSync(
    'apps/web/app/web-api/service-clients/[clientId]/forensics-ai-config/route.ts',
    'utf8',
  );
  const forensicsAiRevokeRoute = fs.readFileSync(
    'apps/web/app/web-api/service-clients/[clientId]/forensics-ai-config/revoke/route.ts',
    'utf8',
  );

  assert.match(watchlistRoute, /export function GET/);
  assert.match(watchlistRoute, /export function PUT/);
  assert.match(watchlistRoute, /proxyServiceClientsRequest/);
  assert.match(
    watchlistRoute,
    /service-clients\/\$\{req\.nextUrl\.pathname\.split\('\/'\)\.at\(-2\) \?\? ''\}\/watchlist-sync/,
  );
  assert.match(topologyRoute, /export function GET/);
  assert.match(topologyRoute, /export function PUT/);
  assert.match(topologyRoute, /proxyServiceClientsRequest/);
  assert.match(
    topologyRoute,
    /service-clients\/\$\{req\.nextUrl\.pathname\.split\('\/'\)\.at\(-2\) \?\? ''\}\/topology-sync/,
  );
  assert.match(forensicsRoute, /export function GET/);
  assert.match(forensicsRoute, /export function PUT/);
  assert.match(forensicsRoute, /proxyServiceClientsRequest/);
  assert.match(
    forensicsRoute,
    /service-clients\/\$\{req\.nextUrl\.pathname\.split\('\/'\)\.at\(-2\) \?\? ''\}\/forensics-processor/,
  );
  assert.match(forensicsAiRoute, /export function GET/);
  assert.match(forensicsAiRoute, /export function PUT/);
  assert.match(forensicsAiRoute, /proxyServiceClientsRequest/);
  assert.match(forensicsAiRevokeRoute, /export function POST/);
  assert.match(forensicsAiRevokeRoute, /forensics-ai-config\/revoke/);
});

test('Forensics AI settings have matching English and Arabic copy with localized accessible labels', () => {
  const source = fs.readFileSync(
    'apps/web/components/service-clients/service-client-ops.tsx',
    'utf8',
  );
  const en = JSON.parse(fs.readFileSync('apps/web/i18n/messages/en.json', 'utf8')).settings
    .serviceClients.forensicsAi;
  const ar = JSON.parse(fs.readFileSync('apps/web/i18n/messages/ar.json', 'utf8')).settings
    .serviceClients.forensicsAi;

  assert.deepEqual(Object.keys(ar).sort(), Object.keys(en).sort());
  assert.deepEqual(Object.keys(ar.states).sort(), Object.keys(en.states).sort());
  assert.deepEqual(Object.keys(ar.modes).sort(), Object.keys(en.modes).sort());
  assert.deepEqual(Object.keys(ar.errors).sort(), Object.keys(en.errors).sort());
  for (const key of [
    'title',
    'description',
    'configurationState',
    'executionMode',
    'recipeRef',
    'providerRef',
    'modelRef',
    'validationRequired',
    'liveReady',
    'mockOnly',
    'revokeConfirmTitle',
    'revokeConfirmDescription',
  ]) {
    assert.match(ar[key], /[\u0600-\u06ff]/, `${key} needs Arabic copy`);
    assert.notEqual(ar[key], en[key], `${key} must not fall back to English`);
  }
  assert.match(source, /aria-label=\{label\}/);
  assert.match(source, /<DialogTitle>\{t\('forensicsAi\.revokeConfirmTitle'\)\}<\/DialogTitle>/);
  assert.match(source, /role="alert"[\s\S]*?\{forensicsAiFormError\}/);
  assert.match(source, /locale === 'ar' \? 'rtl' : 'ltr'/);
  assert.match(source, /dir=\{selectDirection\}/);
  assert.match(source, /forensicsAiFailureKey/);
  for (const key of Object.keys(en.errors)) {
    assert.match(ar.errors[key], /[\u0600-\u06ff]/, `errors.${key} needs Arabic copy`);
    assert.notEqual(ar.errors[key], en.errors[key], `errors.${key} must not fall back to English`);
  }
});

test('service owner Helm configs render webhook sync allowlist env vars', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const source = fs.readFileSync(templatePath, 'utf8');
    const ownerConfig = (name) => {
      const end = source.indexOf(`name: ${name}`);
      assert.notEqual(end, -1, `${name} must be present`);
      const start = source.lastIndexOf('apiVersion: v1', end);
      assert.notEqual(start, -1, `${name} must have a data block`);
      return source.slice(start, end);
    };
    const deviceIdentityConfig = ownerConfig('device-identity-config');
    const integrationDispatcherConfig = ownerConfig('integration-dispatcher-config');

    for (const envName of [
      'INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
      'TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
      'WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
    ]) {
      assert.ok(deviceIdentityConfig.includes(envName), `device-identity must render ${envName}`);
      assert.ok(
        integrationDispatcherConfig.includes(envName),
        `integration-dispatcher must render ${envName}`,
      );
    }
  }
});

test('service-client onboarding e2e exercises Settings routes directly', () => {
  const source = fs.readFileSync('apps/web/tests/e2e/service-client-onboarding.spec.ts', 'utf8');

  assert.match(source, /\/en\/settings\/service-clients/);
  assert.doesNotMatch(source, /\/en\/setup\/service-clients/);
});
