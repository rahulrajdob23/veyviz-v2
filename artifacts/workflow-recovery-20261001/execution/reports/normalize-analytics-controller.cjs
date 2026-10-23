const fs=require('node:fs');
const target='services/analytics/src/domains/analytics-core/analytics-core.controller.ts';
const original=fs.readFileSync(target,'utf8');fs.writeFileSync(target,original.replace(/\r\n/g,'\n'));
