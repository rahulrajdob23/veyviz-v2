#!/usr/bin/env node
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export async function removeUnsafeRecordingExportTtl(db, apply = false) {
  const collection = db.collection('recording_export_jobs');
  let indexes;
  try { indexes = await collection.listIndexes().toArray(); }
  catch (error) { if (error?.code === 26 || error?.codeName === 'NamespaceNotFound') return { status: 'already_absent' }; throw error; }
  const index = indexes.find(candidate => candidate.name === 'recording_export_purge_ttl');
  if (!index) return { status: 'already_absent' };
  if (JSON.stringify(index.key) !== JSON.stringify({ purgeAt: 1 }) || index.expireAfterSeconds !== 0 || index.partialFilterExpression || index.unique) {
    throw new Error('Named recording export index differs from the reviewed old TTL definition');
  }
  if (!apply) return { status: 'would_drop', index: index.name };
  await collection.dropIndex(index.name);
  if ((await collection.listIndexes().toArray()).some(candidate => candidate.name === index.name)) throw new Error('Recording export TTL index remains');
  return { status: 'dropped', index: index.name };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Explicit Cloud migration only. No generic/shared database fallback and no URI logging.
  if (process.env.RECORDINGS_MIGRATION_EXECUTION !== 'cloud-build') throw new Error('Cloud Build migration execution is required');
  const uri = process.env.RECORDINGS_MONGO_URI;
  const database = process.env.RECORDINGS_MONGO_DB;
  if (!uri || !database) throw new Error('Explicit Recordings owner database binding is required');
  const require = createRequire(new URL('../../services/recordings/package.json', import.meta.url));
  const { MongoClient } = require('mongoose').mongo;
  const client = new MongoClient(uri);
  try {
    await client.connect();
    process.stdout.write(`${JSON.stringify(await removeUnsafeRecordingExportTtl(client.db(database), process.argv.includes('--apply')))}\n`);
  } finally { await client.close(); }
}
