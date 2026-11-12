import { existsSync, readFileSync } from 'node:fs';
import { Pool } from 'pg';
import { dirname, join } from 'node:path';
import { applyDeviceIdentitySchema } from './device-identity-schema';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const connectionString = readRequiredFile(args.targetPostgresUrlFile);
  const sql = [
    readRequiredFile(args.schemaFile),
    readRequiredFile(join(dirname(args.schemaFile), '002_service_client_ai_assignment_audit.sql')),
    readRequiredFile(join(dirname(args.schemaFile), '003_measurement_work_assignments.sql')),
    readRequiredFile(join(dirname(args.schemaFile), '004_measurement_plan_control.sql')),
    readRequiredFile(join(dirname(args.schemaFile), '005_generic_observation_grants.sql')),
  ].join('\n');
  const pool = new Pool({
    application_name: 'veyviz-device-identity-schema-migration',
    connectionString,
    max: 1,
  });
  try {
    const proof = await applyDeviceIdentitySchema(pool, sql);
    process.stdout.write(`${JSON.stringify(proof)}\n`);
  } finally {
    await pool.end();
  }
}

function parseArgs(argv: string[]) {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith('--') || !value) throw new Error('INVALID_SCHEMA_ARGUMENTS');
    values.set(key, value);
  }
  const targetPostgresUrlFile = values.get('--target-postgres-url-file');
  const schemaFile = values.get('--schema-file');
  if (!targetPostgresUrlFile || !schemaFile) throw new Error('INVALID_SCHEMA_ARGUMENTS');
  return { targetPostgresUrlFile, schemaFile };
}

function readRequiredFile(path: string) {
  if (!existsSync(path)) throw new Error('SCHEMA_INPUT_FILE_MISSING');
  const value = readFileSync(path, 'utf8').trim();
  if (!value) throw new Error('SCHEMA_INPUT_FILE_EMPTY');
  return value;
}

main().catch((error: unknown) => {
  const code =
    error instanceof Error && /^[A-Z0-9_]+$/.test(error.message)
      ? error.message
      : 'DEVICE_IDENTITY_SCHEMA_MIGRATION_FAILED';
  process.stderr.write(`${JSON.stringify({ status: 'failed', code })}\n`);
  process.exitCode = 1;
});
