import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removeUnsafeRecordingExportTtl } from './20261108-recording-export-recovery-ttl.mjs';

test('only the reviewed legacy TTL definition is removed, with explicit apply', async () => {
  let indexes = [{ name: 'recording_export_purge_ttl', key: { purgeAt: 1 }, expireAfterSeconds: 0 }, { name: '_id_', key: { _id: 1 } }];
  const dropped = [];
  const db = { collection(name) { assert.equal(name, 'recording_export_jobs'); return {
    listIndexes: () => ({ toArray: async () => indexes }),
    dropIndex: async name => { dropped.push(name); indexes = indexes.filter(index => index.name !== name); },
  }; } };
  assert.equal((await removeUnsafeRecordingExportTtl(db)).status, 'would_drop');
  assert.deepEqual(dropped, []);
  assert.equal((await removeUnsafeRecordingExportTtl(db, true)).status, 'dropped');
  assert.deepEqual(dropped, ['recording_export_purge_ttl']);
  assert.equal((await removeUnsafeRecordingExportTtl(db, true)).status, 'already_absent');
});

test('a same-name index with a different definition is a hard stop', async () => {
  const db = { collection: () => ({ listIndexes: () => ({ toArray: async () => [{ name: 'recording_export_purge_ttl', key: { purgeAt: 1 }, expireAfterSeconds: 86400 }] }) }) };
  await assert.rejects(removeUnsafeRecordingExportTtl(db, true), /differs/);
});
