export * from './schemas/alert';
export * from './types';
export * from './domain/ids';
export * from './domain/enums';
export * from './domain/agent';
export * from './domain/camera';
export * from './domain/camera-calibration';
export * from './domain/recording';
export * from './domain/alert';
export * from './domain/timezone';
export * from './domain/site';
export * from './domain/heartbeat';
export * from './domain/livestate';
export * from './domain/pagination';
export * from './domain/dashboard';
export * from './config/dashboard';
export * from './domain/zone';
export * from './config/timeline';
export * from './config/secret-env';
export * from './config/service-mongo';
export * from './domain/history';
export * from './domain/alert-type';
export * from './domain/permission-catalog';
export * from './domain/operations-ledger';
export * from './domain/report-run-context';
export * from './domain/report-contract';
export * from './domain/delivery-outbox';
// `./domain/delivery-outbox-hash` is deliberately NOT re-exported here: it needs Node `crypto`,
// and this barrel is bundled into the browser (apps/web), where `export *` compiles to an
// unconditional CommonJS dependency no bundler can tree-shake. Server-side callers import it by
// path instead: '@veyviz/shared/dist/domain/delivery-outbox-hash'.
// The tenant-deployment island — `./domain/capability-pack-catalog`,
// `./domain/service-pack-catalog`, `./domain/menu-projection`,
// `./domain/tenant-deployment-profile` and `./domain/tenant-deployment-rendering` — is
// deliberately NOT re-exported here. It describes how a tenant cell is deployed, which is a
// build-time concern with no reader in the product: its only consumers are the `tools/k8s`
// renderers and validators, and they already load the compiled files by path
// ('libs/shared/dist/domain/<name>.js'). This barrel is bundled into the browser (apps/web),
// where `export *` compiles to an unconditional CommonJS dependency no bundler can tree-shake,
// so re-exporting them shipped ~38 KB of deployment schemas to every operator's browser.
// Add a re-export back only if product code genuinely needs one of these symbols.
export * from './domain/tenant-workspace-catalog';
export * from './domain/tenant-catalog-projection';
export * from './domain/integration-providers';
export * from './domain/redis-publisher';
export * from './domain/ai-rule-criteria';
export * from './domain/ai-rule-measurements';
export * from './domain/measurement-v2';
export * from './domain/measurement-v2-flags';
export * from './domain/plate-text';
export * from './domain/notification-recipient';
export * from './domain/adaptive-poller';
export * from './i18n';
