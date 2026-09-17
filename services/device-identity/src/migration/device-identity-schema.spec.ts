import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
    assert.equal(result.migration, '002_service_client_ai_assignment_audit');
    assert.equal(result.tableCount, 11);
    assert.doesNotMatch(JSON.stringify(result), /postgres|password|secret/i);
  });

  it('ships a permanent customer cutoff trigger on every credential writer table', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'migrations/001_device_identity_authority.sql'),
      'utf8',
    );
    assert.match(sql, /create table if not exists device_identity_tenant_cutoffs/);
    for (const table of [
      'device_identity_devices',
      'device_identity_device_certificates',
      'device_identity_service_clients',
      'device_identity_service_client_certificates',
      'device_identity_bootstrap_tokens',
      'device_identity_certificate_authorities',
      'device_identity_revocations',
      'device_identity_integration_subscriptions',
    ]) {
      assert.match(sql, new RegExp(`'${table}'`));
    }
    assert.match(sql, /raise exception 'customer removal is in progress'/);
  });

  it('adds immutable assignment audit and the existing tenant cutoff fence without an expiry', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'migrations/002_service_client_ai_assignment_audit.sql'),
      'utf8',
    );
    assert.match(sql, /primary key \(tenant_id, client_id, association_version\)/);
    assert.match(sql, /execute function device_identity_reject_cutoff_write/);
    assert.match(sql, /before update on device_identity_ai_assignment_audit/);
    assert.doesNotMatch(sql, /expires_at|interval|delete from/i);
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
