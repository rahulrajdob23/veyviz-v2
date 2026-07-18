import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyDeviceIdentitySchema, DEVICE_IDENTITY_SCHEMA_TABLES } from './device-identity-schema';

describe('device identity schema migration', () => {
  it('applies the complete authority schema once and returns aggregate proof', async () => {
    const queries: string[] = [];
    const sql = DEVICE_IDENTITY_SCHEMA_TABLES.map(
      (table) => `create table if not exists ${table} (id text);`,
    ).join('\n');

    const result = await applyDeviceIdentitySchema(
      { query: async (query) => void queries.push(query) },
      sql,
    );

    assert.equal(queries.length, 1);
    assert.equal(result.migration, '001_device_identity_authority');
    assert.equal(result.tableCount, 9);
    assert.doesNotMatch(JSON.stringify(result), /postgres|password|secret/i);
  });

  it('fails closed when a required authority table is absent', async () => {
    let called = false;
    await assert.rejects(
      applyDeviceIdentitySchema(
        { query: async () => void (called = true) },
        'create table if not exists device_identity_devices (id text);',
      ),
      /DEVICE_IDENTITY_SCHEMA_CONTRACT_INCOMPLETE/,
    );
    assert.equal(called, false);
  });
});
