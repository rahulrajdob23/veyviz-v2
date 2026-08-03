#!/usr/bin/env node
/**
 * Proves that last night's MongoDB archive can actually be restored.
 *
 * This is NOT the chart's mongodb.backup.proofJob. That job takes its own fresh
 * mongodump off the live server and restores that, so it would have gone green
 * every night while the real archives in the bucket stayed at ~5 KB. Do not
 * enable it and do not treat a green run of it as backup evidence.
 *
 * This drill only ever opens an object that is already in the bucket:
 *
 *   1. list the run directories under gs://<bucket>/<prefix>/ and take the newest
 *   2. read that run's manifest.json and REFUSE a suspiciously small archive
 *   3. run one Job in the cluster that downloads the archive, checks its sha256,
 *      restores every database into a disposable copy, counts the documents in
 *      each collection, drops the copies, and prints the counts
 *   4. fail if any database restored zero documents
 *
 * One command, read-only against the product's own data:
 *
 *   node tools/deploy/run-mongodb-restore-drill.mjs \
 *     --values deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml
 *
 * What an operator needs before it can run:
 *   - gcloud and kubectl on PATH, and kubectl already pointed at the cluster
 *     (gcloud container clusters get-credentials ...)
 *   - read access to gs://<bucket> for the caller (listing + manifest read)
 *   - the mongodb Kubernetes service account in the namespace, which is what the
 *     Job runs as and what already carries GCS read for the nightly backup
 *   - MongoDB reachable in-cluster, and when auth is enforced the
 *     mongodb-authority-secret-manager SecretProviderClass present, which is what
 *     supplies the backup URI
 *
 * --dry-run prints the chosen run id and the Job manifest and touches nothing.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * A dump of the admin database alone is about 5 KB, which is exactly what the
 * production bucket has been collecting. Anything under this floor is treated as
 * a failed backup rather than a small one - a real archive of fourteen service
 * databases cannot be this size.
 */
export const DEFAULT_MINIMUM_ARCHIVE_BYTES = 1024 * 1024;

const REPORT_MARKER = 'VEYVIZ_RESTORE_DRILL_REPORT';

/** Run ids are UTC `YYYYmmddTHHMMSSZ`, so lexicographic order is chronological. */
export function pickNewestRunId(listingLines) {
  const runIds = new Set();
  for (const line of listingLines) {
    const match = /\/([0-9]{8}T[0-9]{6}Z)\/?$/u.exec(String(line).trim());
    if (match) runIds.add(match[1]);
  }
  if (!runIds.size) {
    throw new Error(
      'no backup runs found in the bucket: the nightly CronJob has never uploaded anything',
    );
  }
  return [...runIds].sort().at(-1);
}

export function assertUsableArchive(
  manifest,
  { minimumBytes = DEFAULT_MINIMUM_ARCHIVE_BYTES } = {},
) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('backup manifest is missing or unreadable');
  }
  const { archiveObject, archiveSha256, archiveBytes } = manifest;
  if (typeof archiveObject !== 'string' || !archiveObject) {
    throw new Error('backup manifest names no archive object');
  }
  if (typeof archiveSha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(archiveSha256)) {
    throw new Error('backup manifest carries no usable archive sha256');
  }
  if (typeof archiveBytes !== 'number' || !Number.isFinite(archiveBytes)) {
    throw new Error('backup manifest carries no archive byte count');
  }
  if (archiveBytes < minimumBytes) {
    throw new Error(
      `backup archive is ${archiveBytes} bytes, below the ${minimumBytes} byte floor: ` +
        'this is an empty or admin-only dump, not a backup of the product databases',
    );
  }
  return manifest;
}

export function assertRestoreReport(report, databases) {
  if (!report || !Array.isArray(report.databases)) {
    throw new Error('the restore drill produced no report');
  }
  const seen = new Map(report.databases.map((entry) => [entry.database, entry]));
  const empty = [];
  for (const database of databases) {
    const entry = seen.get(database);
    if (!entry) throw new Error(`the restore drill never reported on ${database}`);
    if (!(entry.documents > 0)) empty.push(database);
  }
  if (empty.length === databases.length) {
    throw new Error(
      `the archive restored zero documents for every database (${empty.join(', ')}): ` +
        'it holds no product data',
    );
  }
  return { empty, report };
}

/**
 * The in-pod restore. Everything lands in `<database>_restore_drill_<runId>` and
 * is dropped again, so the drill can never touch a live database - and the guard
 * below refuses to build a Job where a target name collides with a source one.
 */
export function buildRestoreDrillJob({
  name,
  namespace,
  runId,
  bucket,
  archiveObject,
  archiveSha256,
  databases,
  serviceAccountName,
  mongoHost,
  mongoPort,
  authManaged,
  mongoImage = 'mongo:7',
  cloudSdkImage = 'gcr.io/google.com/cloudsdktool/google-cloud-cli:slim',
}) {
  if (!databases?.length) throw new Error('no databases to restore');
  const suffix = `restore_drill_${runId.replace(/[^A-Za-z0-9_]/gu, '')}`;
  const pairs = databases.map((database) => ({
    source: database,
    target: `${database}_${suffix}`,
  }));
  const collision = pairs.find((pair) => databases.includes(pair.target));
  if (collision) {
    throw new Error(`refusing to restore over a live database: ${collision.target}`);
  }

  const connect = authManaged
    ? '"$MONGO_SERVER_URI"'
    : '--host "$MONGODB_HOST" --port "$MONGODB_PORT"';
  const readUri = authManaged
    ? [
        'MONGO_URI="$(cat /run/secrets/veyviz/BACKUP_URI)"',
        'MONGO_SERVER_URI="$(mongosh --nodb --quiet --eval \'const { readFileSync } = require("fs"); const uri = new URL(readFileSync("/run/secrets/veyviz/BACKUP_URI", "utf8").trim()); uri.pathname = "/"; print(uri.toString())\')"',
      ]
    : [];
  const shellConnect = authManaged
    ? '"$MONGO_URI"'
    : '--host "$MONGODB_HOST" --port "$MONGODB_PORT"';

  const nsFlags = pairs
    .flatMap((pair) => [
      `--nsInclude='${pair.source}.*'`,
      `--nsFrom='${pair.source}.*'`,
      `--nsTo='${pair.target}.*'`,
    ])
    .join(' ');

  // One mongosh pass: count, report, drop. It throws when nothing came back, so
  // the Job itself fails rather than completing with an empty report.
  const countScript = [
    `const pairs = ${JSON.stringify(pairs)};`,
    'const databases = pairs.map(({ source, target }) => {',
    '  const scratch = db.getSiblingDB(target);',
    '  const collections = scratch.getCollectionNames().map((name) => ({',
    '    collection: name,',
    '    documents: scratch.getCollection(name).countDocuments({}),',
    '  }));',
    '  return {',
    '    database: source,',
    '    collections,',
    '    documents: collections.reduce((total, entry) => total + entry.documents, 0),',
    '  };',
    '});',
    'for (const { target } of pairs) db.getSiblingDB(target).dropDatabase();',
    `print(${JSON.stringify(REPORT_MARKER)} + " " + JSON.stringify({ databases }));`,
    'const total = databases.reduce((sum, entry) => sum + entry.documents, 0);',
    'if (total === 0) throw new Error("restored archive holds no documents at all");',
  ].join('\n');

  return {
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: {
      name,
      namespace,
      labels: {
        'app.kubernetes.io/name': name,
        'app.kubernetes.io/component': 'mongodb-restore-drill',
        'app.kubernetes.io/part-of': 'veyviz-hub',
      },
      annotations: {
        'backup.veyviz.com/method': 'nightly-archive-restore-drill',
        'backup.veyviz.com/run-id': runId,
      },
    },
    spec: {
      backoffLimit: 0,
      ttlSecondsAfterFinished: 3600,
      template: {
        metadata: {
          labels: {
            'app.kubernetes.io/name': name,
            'app.kubernetes.io/component': 'mongodb-restore-drill',
            'app.kubernetes.io/part-of': 'veyviz-hub',
          },
        },
        spec: {
          serviceAccountName,
          automountServiceAccountToken: true,
          restartPolicy: 'Never',
          securityContext: { fsGroup: 999, seccompProfile: { type: 'RuntimeDefault' } },
          initContainers: [
            {
              name: 'download-archive',
              image: cloudSdkImage,
              imagePullPolicy: 'IfNotPresent',
              env: [
                { name: 'BACKUP_BUCKET', value: bucket },
                { name: 'ARCHIVE_OBJECT', value: archiveObject },
                { name: 'ARCHIVE_SHA256', value: archiveSha256 },
                { name: 'CLOUDSDK_CONFIG', value: '/work/.gcloud' },
              ],
              command: ['/bin/sh', '-ec'],
              args: [
                [
                  'gcloud storage cp "gs://${BACKUP_BUCKET}/${ARCHIVE_OBJECT}" /work/mongodb.archive.gz',
                  'echo "${ARCHIVE_SHA256}  /work/mongodb.archive.gz" | sha256sum -c -',
                ].join('\n'),
              ],
              resources: {
                requests: { cpu: '25m', memory: '64Mi' },
                limits: { cpu: '500m', memory: '512Mi' },
              },
              securityContext: {
                allowPrivilegeEscalation: false,
                runAsNonRoot: true,
                runAsUser: 999,
                capabilities: { drop: ['ALL'] },
              },
              volumeMounts: [{ name: 'work', mountPath: '/work' }],
            },
          ],
          containers: [
            {
              name: 'restore-and-count',
              image: mongoImage,
              imagePullPolicy: 'IfNotPresent',
              env: [
                { name: 'MONGODB_HOST', value: mongoHost },
                { name: 'MONGODB_PORT', value: String(mongoPort) },
              ],
              command: ['/bin/sh', '-ec'],
              args: [
                [
                  ...readUri,
                  `mongorestore ${authManaged ? `--uri ${connect}` : connect} --archive=/work/mongodb.archive.gz --gzip ${nsFlags}`,
                  `mongosh ${shellConnect} --quiet --eval '${countScript.replace(/'/gu, "'\\''")}'`,
                ].join('\n'),
              ],
              resources: {
                requests: { cpu: '100m', memory: '256Mi' },
                limits: { cpu: '1', memory: '2Gi' },
              },
              securityContext: {
                allowPrivilegeEscalation: false,
                runAsNonRoot: true,
                runAsUser: 999,
                capabilities: { drop: ['ALL'] },
              },
              volumeMounts: [
                { name: 'work', mountPath: '/work' },
                ...(authManaged
                  ? [
                      {
                        name: 'secret-manager-csi',
                        mountPath: '/run/secrets/veyviz',
                        readOnly: true,
                      },
                    ]
                  : []),
              ],
            },
          ],
          volumes: [
            { name: 'work', emptyDir: {} },
            ...(authManaged
              ? [
                  {
                    name: 'secret-manager-csi',
                    csi: {
                      driver: 'secrets-store-gke.csi.k8s.io',
                      readOnly: true,
                      volumeAttributes: { secretProviderClass: 'mongodb-authority-secret-manager' },
                    },
                  },
                ]
              : []),
          ],
        },
      },
    },
  };
}

export function parseRestoreReport(logText) {
  const line = String(logText)
    .split('\n')
    .reverse()
    .find((entry) => entry.includes(REPORT_MARKER));
  if (!line) return null;
  return JSON.parse(line.slice(line.indexOf(REPORT_MARKER) + REPORT_MARKER.length).trim());
}

export function readBackupSettings(valuesPath, { root = repositoryRoot } = {}) {
  const values = yaml.load(readFileSync(resolve(root, valuesPath), 'utf8')) ?? {};
  const base = yaml.load(readFileSync(resolve(root, 'deploy/helm/veyviz-hub/values.yaml'), 'utf8'));
  const mongodb = { ...base.mongodb, ...(values.mongodb ?? {}) };
  const backup = { ...(base.mongodb?.backup ?? {}), ...(values.mongodb?.backup ?? {}) };
  if (!backup.bucket) throw new Error(`${valuesPath} has no mongodb.backup.bucket`);
  const databases = backup.restoreDatabases ?? [];
  if (!databases.length) throw new Error(`${valuesPath} lists no mongodb.backup.restoreDatabases`);
  return {
    bucket: backup.bucket,
    prefix: String(backup.prefix ?? 'ops-backups/mongodb').replace(/\/$/u, ''),
    serviceAccountName: backup.serviceAccountName ?? 'mongodb',
    databases,
    mongodbName: mongodb.name,
    mongodbPort: mongodb.port,
    authManaged: (mongodb.auth?.phase ?? 'disabled') !== 'disabled',
    namespace: values.tenant?.namespace ?? values.global?.namespace,
  };
}

function run(command, args, { input, allowFailure = false } = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    input,
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  if (!allowFailure && result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
  }
  return result;
}

function flag(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

async function main() {
  const valuesPath = flag('--values');
  if (!valuesPath) {
    console.error(
      'Usage: run-mongodb-restore-drill.mjs --values <helm values file> [--namespace ns] [--run-id id] [--min-bytes n] [--dry-run]',
    );
    process.exit(2);
  }
  const settings = readBackupSettings(valuesPath);
  const namespace = flag('--namespace', settings.namespace);
  if (!namespace) throw new Error('could not resolve a namespace; pass --namespace');
  const minimumBytes = Number(flag('--min-bytes', DEFAULT_MINIMUM_ARCHIVE_BYTES));
  const dryRun = process.argv.includes('--dry-run');

  const prefixUri = `gs://${settings.bucket}/${settings.prefix}/`;
  const runId =
    flag('--run-id') ??
    pickNewestRunId(run('gcloud', ['storage', 'ls', prefixUri]).stdout.split('\n'));
  const manifest = assertUsableArchive(
    JSON.parse(run('gcloud', ['storage', 'cat', `${prefixUri}${runId}/manifest.json`]).stdout),
    { minimumBytes },
  );
  console.log(
    `run ${runId}: ${manifest.archiveBytes} bytes, sha256 ${manifest.archiveSha256.slice(0, 12)}...`,
  );

  const job = buildRestoreDrillJob({
    name: `mongodb-restore-drill-${runId.toLowerCase()}`,
    namespace,
    runId,
    bucket: settings.bucket,
    archiveObject: manifest.archiveObject,
    archiveSha256: manifest.archiveSha256,
    databases: settings.databases,
    serviceAccountName: settings.serviceAccountName,
    mongoHost: `${settings.mongodbName}-0.${settings.mongodbName}.${namespace}.svc.cluster.local`,
    mongoPort: settings.mongodbPort,
    authManaged: settings.authManaged,
  });

  if (dryRun) {
    console.log(yaml.dump(job));
    return;
  }

  const jobName = job.metadata.name;
  run('kubectl', ['apply', '-n', namespace, '-f', '-'], { input: yaml.dump(job) });
  try {
    const waited = run(
      'kubectl',
      ['wait', '-n', namespace, `job/${jobName}`, '--for=condition=complete', '--timeout=30m'],
      { allowFailure: true },
    );
    const logs = run('kubectl', ['logs', '-n', namespace, `job/${jobName}`, '--all-containers'], {
      allowFailure: true,
    }).stdout;
    console.log(logs);
    if (waited.status !== 0) {
      throw new Error(`restore drill Job did not complete: ${waited.stderr || waited.stdout}`);
    }
    const { empty } = assertRestoreReport(parseRestoreReport(logs), settings.databases);
    console.log(
      empty.length
        ? `restore drill PASSED; empty in this archive: ${empty.join(', ')}`
        : 'restore drill PASSED; every database restored with documents',
    );
  } finally {
    run('kubectl', ['delete', 'job', '-n', namespace, jobName, '--ignore-not-found'], {
      allowFailure: true,
    });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
