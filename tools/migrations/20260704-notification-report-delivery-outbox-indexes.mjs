#!/usr/bin/env node
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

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

export const jobIndexes = [
  {
    key: { tenantId: 1, idempotencyKey: 1 },
    options: {
      name: 'delivery_job_tenant_idempotency_unique',
      unique: true,
    },
  },
  {
    key: { tenantId: 1, status: 1, retryAfter: 1, updatedAt: 1 },
    options: { name: 'delivery_job_due_claim' },
  },
  {
    key: { status: 1, claimExpiresAt: 1 },
    options: { name: 'delivery_job_stale_claim' },
  },
  {
    key: { tenantId: 1, sourceDomain: 1, sourceId: 1 },
    options: { name: 'delivery_job_tenant_source' },
  },
  {
    key: {
      tenantId: 1,
      sourceDomain: 1,
      sourceId: 1,
      channel: 1,
      recipientHash: 1,
    },
    options: { name: 'delivery_job_tenant_source_recipient' },
  },
  {
    key: { expiresAt: 1 },
    options: {
      name: 'delivery_job_expires_ttl',
      expireAfterSeconds: 0,
    },
  },
];

export const attemptIndexes = [
  {
    key: { tenantId: 1, deliveryJobId: 1, attemptNumber: 1 },
    options: { name: 'delivery_attempt_job_number', unique: true },
  },
  {
    key: { tenantId: 1, status: 1, attemptedAt: -1 },
    options: { name: 'delivery_attempt_tenant_status_time' },
  },
  {
    key: { tenantId: 1, sourceDomain: 1, sourceId: 1 },
    options: { name: 'delivery_attempt_tenant_source' },
  },
  {
    key: { expiresAt: 1 },
    options: {
      name: 'delivery_attempt_expires_ttl',
      expireAfterSeconds: 0,
    },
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
  const requireFromAlerts = createRequire(
    new URL('../../services/alerts/package.json', import.meta.url),
  );
  const { MongoClient } = requireFromAlerts('mongoose').mongo;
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

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
