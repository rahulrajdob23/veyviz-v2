'use strict';
// Read-only imports: no owner construction, database connection, polling, or writes.
const c = require('./LP06-common.cjs');
const products = {
  lpr: ['domains/lpr-read.schemas','domains/lpr-outbox.schemas','domains/lpr-authority.service','domains/lpr-recognition-materializer.service','domains/lpr-outbox.service','domains/lpr-write.controller','domains/lpr-tenant-purge.service','domains/lpr-analytics-summary.dispatcher'],
  alerts: ['http-rpc-exception.filter','models/alert.model','models/alert-incident.model','models/alert-type.model','workflow/alerts-outbox.store','models/alerts-incident-journal.model','models/alerts-incident-change.model','services/alert-types.service','app.service','domains/alerts/alerts.service','domains/alerts/alerts.controller','services/alerts-incident-journal.service','services/alerts-incident-changes.service'],
  topology: ['domains/topology/topology.service','domains/topology/topology.controller','services/cameras.service','services/sites.service'],
  analytics: ['models/lpr-analytics-summary-fact.model','domains/lpr/lpr-summary-fact.service','domains/lpr/lpr.controller'],
};
for (const [service, files] of Object.entries(products)) {
  if (process.argv[2] === 'worker' && service !== 'lpr') continue;
  for (const file of files) c.r.product(service, file);
}
// Native Nest bootstrap imports are needed in the parent profile too.
if (process.argv[2] !== 'worker') { require('@nestjs/core'); require('@nestjs/microservices'); }
require('@nestjs/mongoose/dist/mongoose.providers');
const result = { mode: process.argv[2] || 'parent', memory: process.memoryUsage(), pins: c.pins() };
for(const file of ['services/lpr/src/lpr.module.ts','services/lpr/dist/lpr.module.js','pnpm-lock.yaml',require('node:path').relative(c.r.root,require.resolve('@nestjs/mongoose/dist/mongoose.providers')).replaceAll('\\','/'),require('node:path').relative(c.r.root,require.resolve('mongoose/lib/model')).replaceAll('\\','/')]) result.pins[file]=c.hash(c.fs.readFileSync(c.path.join(c.r.root,file)));
if (process.argv[3]) c.fs.writeFileSync(process.argv[3], JSON.stringify(result, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ mode: result.mode, rssMiB: Math.ceil(result.memory.rss/1048576), heapUsedMiB: Math.ceil(result.memory.heapUsed/1048576), pins: Object.keys(result.pins).length }));
module.exports = { products };
