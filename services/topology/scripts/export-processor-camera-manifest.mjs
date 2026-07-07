#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { renderProcessorCameraManifest } from '../../runtime-config-refresher/src/renderers.mjs';

const mongoContainer = process.env.MONGO_CONTAINER || 'veyviz-hub-mongo-1';
const mongoUri =
  process.env.MONGO_DOCKER_URI ||
  'mongodb://127.0.0.1:27017/veyviz?tls=true&tlsAllowInvalidCertificates=true';
const outputPath =
  process.env.PROCESSOR_CAMERA_MANIFEST_OUTPUT_PATH ||
  path.resolve(process.cwd(), '../../runtime/generated/processor-cameras.json');
const sdPathTemplate =
  process.env.PROCESSOR_SD_RTSP_PATH_TEMPLATE ||
  'tenants/{tenantId}/agents/{agentId}/{cameraId}/sd';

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
  const rendered = renderProcessorCameraManifest({ cameras }, { sdPathTemplate });
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, rendered.text, 'utf8');
  console.log(
    JSON.stringify(
      {
        ok: true,
        outputPath,
        ...rendered.summary,
      },
      null,
      2,
    ),
  );
}

run().catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
