'use strict';
const fs = require('node:fs');
const source = 'E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/.env.local.vm';
async function main() {
  const inherited = process.env.FORENSICS_DB_PASSWORD || process.env.PGPASSWORD;
  const line = inherited ? undefined : fs.readFileSync(source, 'utf8').split(/\r?\n/)
    .find(value => /^\s*FORENSICS_DB_PASSWORD\s*=/.test(value));
  let value = inherited || line?.slice(line.indexOf('=') + 1).trim();
  if (value && ['"', "'"].includes(value[0]) && value.at(-1) === value[0]) value = value.slice(1, -1);
  if (!value) throw new Error('Existing PostgreSQL credential unavailable');
  const { Pool } = require('pg');
  const pool = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics',
    database: 'workflow_forensics_root', password: value, max: 1,
    connectionTimeoutMillis: 4000, query_timeout: 4000 });
  try {
    await pool.query('SELECT 1');
    console.log(JSON.stringify({ credentialSource: inherited ? 'inherited-environment' : source,
      connected: true, writes: 0 }));
  } finally { await pool.end(); }
  if (process.argv.includes('--execute')) {
    const leasePath = process.argv[process.argv.indexOf('--lease') + 1];
    if (!process.argv.includes('--lease') || !leasePath) throw new Error('Root lease path required');
    process.env.FORENSICS_DB_PASSWORD = value;
    try { await require('./Forensics-read-projection-real-pg-20261006.cjs')
      .run(JSON.parse(fs.readFileSync(leasePath, 'utf8'))); }
    finally { if (inherited) process.env.FORENSICS_DB_PASSWORD = inherited;
      else delete process.env.FORENSICS_DB_PASSWORD; }
  }
}
main().catch(error => {
  console.log(JSON.stringify({ completed: false, errorName: error.name, errorCode: error.code }));
  process.exitCode = 1;
});
