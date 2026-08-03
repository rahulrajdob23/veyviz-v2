import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_MINIMUM_ARCHIVE_BYTES,
  assertRestoreReport,
  assertUsableArchive,
  buildRestoreDrillJob,
  parseRestoreReport,
  pickNewestRunId,
  readBackupSettings,
} from './run-mongodb-restore-drill.mjs';

const manifest = {
  runId: '20260803T201700Z',
  archiveObject: 'ops-backups/mongodb/20260803T201700Z/mongodb.archive.gz',
  archiveSha256: 'a'.repeat(64),
  archiveBytes: 40 * 1024 * 1024,
};

test('the newest run is taken and an empty bucket is refused', () => {
  assert.equal(
    pickNewestRunId([
      'gs://b/ops-backups/mongodb/20260801T201700Z/',
      'gs://b/ops-backups/mongodb/20260803T201700Z/',
      'gs://b/ops-backups/mongodb/20260802T201700Z/',
      '',
    ]),
    '20260803T201700Z',
  );
  assert.throws(() => pickNewestRunId([]), /never uploaded anything/u);
});

test('a 5 KB archive is a failed backup, not a small one', () => {
  // The production bucket has been collecting ~5 KB objects for weeks because the
  // dump only ever covered the admin database. A drill that accepts one of those
  // is the defect it exists to catch.
  assert.throws(
    () => assertUsableArchive({ ...manifest, archiveBytes: 5 * 1024 }),
    /below the .* byte floor/u,
  );
  assert.throws(() => assertUsableArchive({ ...manifest, archiveSha256: 'nope' }), /sha256/u);
  assert.throws(() => assertUsableArchive(null), /missing or unreadable/u);
  assert.deepEqual(assertUsableArchive(manifest), manifest);
  assert.equal(DEFAULT_MINIMUM_ARCHIVE_BYTES, 1024 * 1024);
});

test('a restore that produced no documents anywhere fails', () => {
  const databases = ['veyviz_staging_alerts', 'veyviz_iam'];
  assert.throws(
    () =>
      assertRestoreReport(
        { databases: databases.map((database) => ({ database, documents: 0, collections: [] })) },
        databases,
      ),
    /zero documents for every database/u,
  );
  assert.throws(() => assertRestoreReport(null, databases), /produced no report/u);
  assert.throws(
    () => assertRestoreReport({ databases: [{ database: 'veyviz_iam', documents: 3 }] }, databases),
    /never reported on veyviz_staging_alerts/u,
  );

  const { empty } = assertRestoreReport(
    {
      databases: [
        { database: 'veyviz_staging_alerts', documents: 912 },
        { database: 'veyviz_iam', documents: 0 },
      ],
    },
    databases,
  );
  assert.deepEqual(empty, ['veyviz_iam']);
});

test('the drill restores into disposable databases only', () => {
  const databases = ['veyviz_staging_alerts', 'veyviz_iam'];
  const job = buildRestoreDrillJob({
    name: 'mongodb-restore-drill-x',
    namespace: 'veyviz-staging',
    runId: '20260803T201700Z',
    bucket: 'veyviz-staging-mongodb-backups',
    archiveObject: manifest.archiveObject,
    archiveSha256: manifest.archiveSha256,
    databases,
    serviceAccountName: 'mongodb',
    mongoHost: 'mongodb-0.mongodb.veyviz-staging.svc.cluster.local',
    mongoPort: 27017,
    authManaged: true,
  });
  const restore = job.spec.template.spec.containers[0].args[0];

  // Every namespace is rewritten to a scratch database and dropped afterwards.
  for (const database of databases) {
    assert.match(
      restore,
      new RegExp(`--nsTo='${database}_restore_drill_20260803T201700Z\\.\\*'`, 'u'),
    );
  }
  assert.match(restore, /dropDatabase\(\)/u);
  // --drop would delete collections in the target before writing; combined with a
  // bad nsTo that is how a drill eats the live database.
  assert.doesNotMatch(restore, /--drop\b/u);

  // The archive comes out of the bucket, never from a fresh dump of the server.
  const download = job.spec.template.spec.initContainers[0];
  assert.match(download.args[0], /gcloud storage cp/u);
  assert.match(download.args[0], /sha256sum -c -/u);
  assert.doesNotMatch(JSON.stringify(job), /mongodump/u);

  assert.throws(
    () =>
      buildRestoreDrillJob({
        name: 'x',
        namespace: 'n',
        runId: '20260803T201700Z',
        bucket: 'b',
        archiveObject: 'o',
        archiveSha256: manifest.archiveSha256,
        databases: ['veyviz_iam', 'veyviz_iam_restore_drill_20260803T201700Z'],
        serviceAccountName: 'mongodb',
        mongoHost: 'h',
        mongoPort: 27017,
        authManaged: false,
      }),
    /refusing to restore over a live database/u,
  );
});

test('the report line survives the surrounding container logs', () => {
  const logs = [
    'restoring veyviz_staging_alerts.alerts',
    'VEYVIZ_RESTORE_DRILL_REPORT {"databases":[{"database":"veyviz_iam","documents":7}]}',
    'done',
  ].join('\n');
  assert.deepEqual(parseRestoreReport(logs), {
    databases: [{ database: 'veyviz_iam', documents: 7 }],
  });
  assert.equal(parseRestoreReport('nothing here'), null);
});

test('the committed staging values supply everything the drill needs', () => {
  const settings = readBackupSettings(
    'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
  );
  assert.equal(settings.bucket, 'veyviz-staging-mongodb-backups');
  assert.equal(settings.prefix, 'ops-backups/mongodb');
  assert.equal(settings.serviceAccountName, 'mongodb');
  assert.equal(settings.authManaged, true);
  assert.ok(settings.databases.includes('veyviz_staging_alerts'));
  assert.ok(settings.mongodbName);
  assert.ok(settings.mongodbPort);
});
