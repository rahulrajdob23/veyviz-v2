#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { clean, renderMqttAclDocument } from '../../runtime-config-refresher/src/renderers.mjs';

const mongoContainer = process.env.MONGO_CONTAINER || 'hub_dashboard-mongo-1';
const mongoUri = process.env.MONGO_DOCKER_URI || 'mongodb://localhost:27017/veyviz';
const outputPath =
  process.env.MQTT_ACL_OUTPUT_PATH ||
  path.resolve(process.cwd(), '../../docker/vernemq/vmq.acl.generated');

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
  const last = lines[lines.length - 1] || '[]';
  return JSON.parse(last);
}

function fetchCollection(name, filter, projection) {
  const js = `JSON.stringify(db.getCollection(${JSON.stringify(name)}).find(${JSON.stringify(
    filter,
  )}, ${JSON.stringify(projection)}).toArray())`;
  return runMongoJs(js);
}

async function run() {
  const devices = fetchCollection(
    'devices',
    { status: { $ne: 'revoked' } },
    { tenantId: 1, deviceId: 1, mqttIdentityEnabled: 1 },
  );
  const agentBindings = fetchCollection(
    'device_agent_bindings',
    {},
    { tenantId: 1, deviceId: 1, agentId: 1 },
  );
  const cameraBindings = fetchCollection(
    'device_camera_bindings',
    {},
    { tenantId: 1, deviceId: 1, cameraId: 1, agentId: 1, siteId: 1 },
  );
  const cameras = fetchCollection(
    'cameras',
    {},
    {
      tenantId: 1,
      id: 1,
      cameraId: 1,
      agentId: 1,
      permitted: 1,
      streamPolicy: 1,
    },
  );

  const rendered = renderMqttAclDocument(
    {
      devices,
      agentBindings,
      cameraBindings,
      cameras,
    },
    {
      internalAclMode: process.env.MQTT_ACL_INTERNAL_MODE,
      internalAclStrict: process.env.MQTT_ACL_INTERNAL_STRICT,
      internalUsers: clean(process.env.MQTT_ACL_INTERNAL_USERS)
        ? process.env.MQTT_ACL_INTERNAL_USERS.split(',').map((entry) => clean(entry))
        : undefined,
      bridgeUser: process.env.MQTT_USERNAME_MQTT_BRIDGE,
      signalingUser: process.env.MQTT_USERNAME_SIGNALING,
      processorUser: process.env.MQTT_USERNAME_PROCESSOR,
    },
  );

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, rendered.text, 'utf8');

  console.log(
    JSON.stringify(
      {
        ok: true,
        outputPath,
        users: rendered.summary.length,
        summary: rendered.summary,
      },
      null,
      2,
    ),
  );
}

try {
  await run();
} catch (error) {
  console.error(
    JSON.stringify(
      {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      },
      null,
      2,
    ),
  );
  process.exit(1);
}
