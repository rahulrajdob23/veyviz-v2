#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const mongoContainer = process.env.MONGO_CONTAINER || 'veyviz-hub-mongo-1';
const mongoUri =
  process.env.MONGO_DOCKER_URI ||
  'mongodb://127.0.0.1:27017/veyviz?tls=true&tlsAllowInvalidCertificates=true';
const outputPath = process.env.DEVICE_CAMERA_CONFLICT_REPORT_PATH
  ? path.resolve(process.cwd(), process.env.DEVICE_CAMERA_CONFLICT_REPORT_PATH)
  : '';

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function runMongoJs(js) {
  const output = execFileSync(
    'docker',
    ['exec', mongoContainer, 'mongosh', '--quiet', mongoUri, '--eval', js],
    { encoding: 'utf8' },
  );
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return JSON.parse(lines[lines.length - 1] || '[]');
}

function fetchCollection(name, filter, projection) {
  const js = `JSON.stringify(db.getCollection(${JSON.stringify(name)}).find(${JSON.stringify(
    filter,
  )}, ${JSON.stringify(projection)}).toArray())`;
  return runMongoJs(js);
}

async function run() {
  const bindings = fetchCollection(
    'device_camera_bindings',
    {},
    { tenantId: 1, deviceId: 1, cameraId: 1, agentId: 1, siteId: 1 },
  );
  const devices = fetchCollection(
    'devices',
    {},
    { tenantId: 1, deviceId: 1, status: 1, lastSeen: 1 },
  );

  const deviceMeta = new Map();
  for (const row of devices) {
    const tenantId = clean(row.tenantId);
    const deviceId = clean(row.deviceId);
    if (!tenantId || !deviceId) continue;
    deviceMeta.set(`${tenantId}:${deviceId}`, {
      status: clean(row.status) || undefined,
      lastSeen: row.lastSeen ? new Date(row.lastSeen).toISOString() : undefined,
    });
  }

  const grouped = new Map();
  for (const row of bindings) {
    const tenantId = clean(row.tenantId);
    const deviceId = clean(row.deviceId);
    const cameraId = clean(row.cameraId);
    if (!tenantId || !deviceId || !cameraId) continue;
    const key = `${tenantId}:${cameraId}`;
    const bucket = grouped.get(key) ?? {
      tenantId,
      cameraId,
      devices: [],
    };
    bucket.devices.push({
      deviceId,
      agentId: clean(row.agentId) || undefined,
      siteId: clean(row.siteId) || undefined,
      ...deviceMeta.get(`${tenantId}:${deviceId}`),
    });
    grouped.set(key, bucket);
  }

  const conflicts = [...grouped.values()]
    .filter((entry) => unique(entry.devices.map((device) => device.deviceId)).length > 1)
    .sort((left, right) =>
      `${left.tenantId}:${left.cameraId}`.localeCompare(
        `${right.tenantId}:${right.cameraId}`,
      ),
    );

  const payload = {
    generatedAt: new Date().toISOString(),
    conflictCount: conflicts.length,
    conflicts,
  };

  const json = `${JSON.stringify(payload, null, 2)}\n`;
  if (outputPath) {
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, json, 'utf8');
  }
  process.stdout.write(json);
}

run().catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
