'use strict';
// Read/hash only. Does not import product modules or create a database/server.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../../..');
const sources = [
  'libs/contracts/src/ai-wakeup-v1.ts',
  'services/topology/src/services/topology-sync.service.ts',
  'services/topology/src/services/topology-sync-outbox.service.ts',
  'services/topology/src/services/ai-sync-report.service.ts',
  'services/topology/src/services/camera-calibrations.service.ts',
  'services/topology/src/services/camera-calibration-frames.service.ts',
  'services/topology/src/services/ai-rule-criteria.service.ts',
  'services/topology/src/services/drawing-revisions.service.ts',
  'services/topology/src/services/measurement-config-delivery.service.ts',
  'services/topology/src/domains/topology/topology.service.ts',
  'services/topology/src/domains/topology/topology.controller.ts',
  'services/topology/src/domains/topology/ai-sync-report.controller.ts',
  'services/topology/src/models/ai-sync-report.model.ts',
  'services/topology/src/models/topology-sync-event.model.ts',
  'services/api-gateway/src/api/topology/ai-sync.service.ts',
  'services/api-gateway/src/api/topology/topology-sync.service.ts',
  'services/api-gateway/src/auth/mtls-certificate-status.service.ts',
  'services/api-gateway/src/auth/service-client-mtls-identity.ts',
  'services/device-identity/src/domain/device-identity-authority.service.ts',
  'services/device-identity/src/domain/device-identity.controller.ts',
  'services/device-identity/src/domain/certificate-authority.service.ts',
  'services/device-identity/src/domain/service-client-lifecycle-owner.service.ts',
  'services/device-identity/src/persistence/device-identity-postgres.service.ts',
  'services/device-identity/src/persistence/device-identity.store.ts',
  'services/device-identity/migrations/001_device_identity_authority.sql',
  'services/analytics/src/services/measurement-v2.service.ts',
  'services/analytics/src/domains/analytics-core/analytics-core.controller.ts',
];
const files = [...sources, ...sources.filter((p) => p.startsWith('services/') && p.endsWith('.ts')).map((p) => p.replace('/src/', '/dist/').replace(/\.ts$/, '.js')), ...fs.readdirSync(__dirname).filter((p) => p.endsWith('.cjs') || p.endsWith('.md')).map((p) => `artifacts/workflow-recovery-20261001/execution/ai-sync/${p}`)];
const entries = Object.fromEntries(files.sort().map((file) => [file, fs.existsSync(path.join(root, file)) ? { sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex') } : { missing: true }]));
fs.writeFileSync(path.join(__dirname, 'prepared-source-hashes.json'), JSON.stringify({ capturedAt: new Date().toISOString(), proofStatus: 'prepared_not_run', entries }, null, 2) + '\n');
console.log(JSON.stringify({ hashed: Object.values(entries).filter((p) => p.sha256).length, missing: Object.entries(entries).filter(([, value]) => value.missing).map(([file]) => file) }));
