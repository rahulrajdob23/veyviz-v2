// Reuse the actual schema-only migration implementation, with process env authority.
const { Pool } = require('pg');
const { readFileSync } = require('node:fs');
const { applyDeviceIdentitySchema, DEVICE_IDENTITY_SCHEMA_TABLES } = require('/app/dist/migration/device-identity-schema');
async function main() {
  if (!process.env.DEVICE_IDENTITY_DB_URL) throw new Error('DEVICE_IDENTITY_DB_AUTHORITY_MISSING');
  const pool = new Pool({ connectionString: process.env.DEVICE_IDENTITY_DB_URL, max: 1 });
  try {
    const sql = ['001_device_identity_authority.sql','002_service_client_ai_assignment_audit.sql'].map(name => readFileSync('/app/migrations/' + name,'utf8')).join('\n');
    await applyDeviceIdentitySchema(pool, sql);
    const tables = await pool.query('select table_name from information_schema.tables where table_schema=$1', ['public']);
    if (!DEVICE_IDENTITY_SCHEMA_TABLES.every(name => tables.rows.some(row => row.table_name === name))) throw new Error('DEVICE_IDENTITY_SCHEMA_READBACK_FAILED');
    console.log(JSON.stringify({ status:'applied_and_verified', tableCount:DEVICE_IDENTITY_SCHEMA_TABLES.length, identityMigration:'not_requested_fresh_local_database' }));
  } finally { await pool.end(); }
}
main().catch(() => { console.error('DEVICE_IDENTITY_LOCAL_SCHEMA_FAILED'); process.exitCode=1; });
