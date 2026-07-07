#!/usr/bin/env node
import { createRequire } from 'node:module';

const requireFromAlerts = createRequire(
  new URL('../../services/alerts/package.json', import.meta.url),
);
const { mongo } = requireFromAlerts('mongoose');
const { MongoClient } = mongo;

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const rollback = args.has('--rollback');

const uri =
  process.env.NOTIFICATION_DELIVERY_MONGO_URI ||
  process.env.MONGO_URI ||
  process.env.MONGODB_URI ||
  process.env.ALERTS_MONGO_URI ||
  process.env.REPORTS_MONGO_URI;
const dbName = process.env.NOTIFICATION_DELIVERY_MONGO_DB;

const jobIndexes = [
  {
    key: { tenantId: 1, idempotencyKey: 1 },
    options: { name: 'tenant_idempotency_unique', unique: true },
  },
  {
    key: { tenantId: 1, status: 1, retryAfter: 1, updatedAt: 1 },
    options: { name: 'tenant_status_retry_updated' },
  },
  {
    key: { tenantId: 1, sourceDomain: 1, sourceId: 1 },
    options: { name: 'tenant_source_lookup' },
  },
  {
    key: {
      tenantId: 1,
      sourceDomain: 1,
      sourceId: 1,
      channel: 1,
      recipientHash: 1,
    },
    options: { name: 'tenant_source_recipient_hash_lookup' },
  },
];

const attemptIndexes = [
  {
    key: { tenantId: 1, deliveryJobId: 1, attemptNumber: 1 },
    options: { name: 'tenant_job_attempt_lookup' },
  },
  {
    key: { tenantId: 1, status: 1, attemptedAt: -1 },
    options: { name: 'tenant_attempt_status_time' },
  },
  {
    key: { tenantId: 1, sourceDomain: 1, sourceId: 1 },
    options: { name: 'tenant_attempt_source_lookup' },
  },
];

function printPlan() {
  console.log(
    JSON.stringify(
      {
        action: rollback ? 'rollback-drop-indexes' : 'create-indexes',
        apply,
        dbName: dbName || '<uri-default>',
        collections: {
          notification_delivery_jobs: jobIndexes.map((index) => index.options.name),
          notification_delivery_attempts: attemptIndexes.map((index) => index.options.name),
        },
        requiresApplyFlag: true,
      },
      null,
      2,
    ),
  );
}

async function createIndexes(db) {
  const jobs = db.collection('notification_delivery_jobs');
  const attempts = db.collection('notification_delivery_attempts');
  for (const index of jobIndexes) {
    await jobs.createIndex(index.key, index.options);
  }
  for (const index of attemptIndexes) {
    await attempts.createIndex(index.key, index.options);
  }
}

async function dropIndexes(db) {
  const jobs = db.collection('notification_delivery_jobs');
  const attempts = db.collection('notification_delivery_attempts');
  for (const index of jobIndexes) {
    await jobs.dropIndex(index.options.name).catch((error) => {
      if (error?.codeName !== 'IndexNotFound') throw error;
    });
  }
  for (const index of attemptIndexes) {
    await attempts.dropIndex(index.options.name).catch((error) => {
      if (error?.codeName !== 'IndexNotFound') throw error;
    });
  }
}

async function main() {
  printPlan();
  if (!apply) {
    return;
  }
  if (!uri) {
    throw new Error('Set NOTIFICATION_DELIVERY_MONGO_URI or MONGO_URI before using --apply.');
  }
  const client = new MongoClient(uri);
  await client.connect();
  try {
    const db = dbName ? client.db(dbName) : client.db();
    if (rollback) {
      await dropIndexes(db);
    } else {
      await createIndexes(db);
    }
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
