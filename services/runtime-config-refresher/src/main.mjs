import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import {
  clean,
  renderLiveTranscoderManifest,
  renderMqttAclDocument,
  renderProcessorCameraManifest,
} from './renderers.mjs';
import { buildRefreshHealth } from './health.mjs';
import { assertLegacyVmAdapterMode } from './runtime-mode.mjs';

assertLegacyVmAdapterMode();

const GLOBAL_STATE_ID = 'global';
const pollMs = parseNumber(process.env.RUNTIME_CONFIG_REFRESH_POLL_MS, 2000);
const debounceMs = parseNumber(process.env.RUNTIME_CONFIG_REFRESH_DEBOUNCE_MS, 10000);
const maxPendingMs = parseNumber(process.env.RUNTIME_CONFIG_REFRESH_MAX_PENDING_MS, 60000);
const reconcileMs = parseNumberAllowZero(
  process.env.RUNTIME_CONFIG_REFRESH_FULL_RECONCILE_MS,
  300000,
);
const httpPort = parseNumber(process.env.RUNTIME_CONFIG_REFRESH_HTTP_PORT, 4011);
const aclOutputPath =
  process.env.RUNTIME_CONFIG_ACL_OUTPUT_PATH || '/runtime/vernemq/vmq.acl.generated';
const processorOutputPath =
  process.env.RUNTIME_CONFIG_PROCESSOR_OUTPUT_PATH || '/runtime/generated/processor-cameras.json';
const transcoderOutputPath =
  process.env.RUNTIME_CONFIG_TRANSCODER_OUTPUT_PATH ||
  '/runtime/generated/live-transcoder-cameras.json';
const processorSdPathTemplate =
  process.env.PROCESSOR_SD_RTSP_PATH_TEMPLATE ||
  'tenants/{tenantId}/agents/{agentId}/{cameraId}/sd';
const transcoderSourcePathTemplate =
  process.env.LIVE_TRANSCODER_SOURCE_PATH_TEMPLATE ||
  'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source';
const transcoderTargetPathTemplate =
  process.env.LIVE_TRANSCODER_TARGET_PATH_TEMPLATE ||
  'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc';
const sdH264TranscodeEnabled = process.env.SD_H264_TRANSCODE_ENABLED !== 'false';
const sdH264SourcePathTemplate =
  process.env.SD_H264_SOURCE_PATH_TEMPLATE || 'tenants/{tenantId}/agents/{agentId}/{cameraId}/sd';
const sdH264TargetPathTemplate =
  process.env.SD_H264_TARGET_PATH_TEMPLATE ||
  'tenants/{tenantId}/agents/{agentId}/{cameraId}/sd_h264';
const runtimeMongoFile = clean(process.env.RUNTIME_CONFIG_MONGO_URI_FILE);
const runtimeMongoUri = runtimeMongoFile
  ? clean(readFileSync(runtimeMongoFile, 'utf8'))
  : clean(process.env.RUNTIME_CONFIG_MONGO_URI);
if (!runtimeMongoUri && clean(process.env.NODE_ENV)?.toLowerCase() === 'production') {
  throw new Error(
    'Runtime Config refresher Mongo authority is missing. Set RUNTIME_CONFIG_MONGO_URI_FILE or RUNTIME_CONFIG_MONGO_URI.',
  );
}
const mongoUri = runtimeMongoUri || 'mongodb://mongo:27017/veyviz_runtime_config';
const mongoDb = clean(process.env.RUNTIME_CONFIG_MONGO_DB) || 'veyviz_runtime_config';
const dockerSocketPath = process.env.RUNTIME_CONFIG_DOCKER_SOCKET || '/var/run/docker.sock';
const mqttServiceName = process.env.RUNTIME_CONFIG_MQTT_SERVICE || 'mqtt';
const processorServiceName = process.env.RUNTIME_CONFIG_PROCESSOR_SERVICE || 'cloud-processor';
const transcoderServiceName = process.env.RUNTIME_CONFIG_TRANSCODER_SERVICE || 'live-transcoder';

// dockerode costs ~26 MB resident and ~1.4 s to load (measured), and is only reached
// when a rendered file actually changed and a compose service has to be restarted.
// Loaded and constructed on first use, so a refresher that restarts nothing pays nothing.
let dockerClient = null;
async function getDocker() {
  if (!dockerClient) {
    const { default: Docker } = await import('dockerode');
    dockerClient = new Docker({ socketPath: dockerSocketPath });
  }
  return dockerClient;
}

let composeProjectName = clean(process.env.COMPOSE_PROJECT_NAME);
let lastFullReconcileAt = 0;

const status = {
  startedAt: new Date().toISOString(),
  lastPollAt: null,
  lastRunAt: null,
  lastRunGeneration: null,
  lastRunTargets: [],
  lastRunChanged: {},
  lastSuccessAt: null,
  lastFailureAt: null,
  lastFailureReason: null,
  lastProjectName: null,
  currentGeneration: null,
  currentAppliedGeneration: null,
  pendingTargets: [],
  pendingAgeMs: null,
  requestedAt: null,
  healthOk: true,
  healthReason: null,
  healthMaxPendingMs: maxPendingMs,
  _lastHealthSignature: null,
};

function parseNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNumberAllowZero(value, fallback) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function toDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

async function connectMongo() {
  await mongoose.connect(mongoUri, {
    dbName: mongoDb,
  });
  return mongoose.connection.db;
}

function updateHealthStatus(state) {
  const previousHealthOk = status.healthOk;
  const previousHealthReason = status.healthReason;
  const health = buildRefreshHealth(state, { maxPendingMs });
  status.currentGeneration = health.generation;
  status.currentAppliedGeneration = health.appliedGeneration;
  status.pendingTargets = [...health.pendingTargets];
  status.pendingAgeMs = health.pendingAgeMs;
  status.requestedAt = health.requestedAt;
  status.healthOk = health.ok;
  status.healthReason = health.reason || null;
  status.healthMaxPendingMs = health.maxPendingMs;

  const signature = `${health.ok}:${health.reason}:${health.pendingTargets.join(',')}:${health.generation}:${health.appliedGeneration}`;
  if (status._lastHealthSignature !== signature) {
    status._lastHealthSignature = signature;
    if (!health.ok) {
      console.error(
        JSON.stringify({
          event: 'runtime_config_refresh_unhealthy',
          reason: health.reason,
          generation: health.generation,
          appliedGeneration: health.appliedGeneration,
          pendingTargets: health.pendingTargets,
          pendingAgeMs: health.pendingAgeMs,
          requestedAt: health.requestedAt,
          lastFailureReason: health.lastFailureReason,
        }),
      );
    } else if (!previousHealthOk || previousHealthReason) {
      console.log(
        JSON.stringify({
          event: 'runtime_config_refresh_healthy',
          generation: health.generation,
          appliedGeneration: health.appliedGeneration,
          pendingTargets: health.pendingTargets,
        }),
      );
    }
  }

  return health;
}

async function refreshHealthStatus(collection) {
  const state = await collection.findOne({ _id: GLOBAL_STATE_ID });
  updateHealthStatus(state);
  return state;
}

async function ensureStateDocument(collection) {
  await collection.updateOne(
    { _id: GLOBAL_STATE_ID },
    {
      $setOnInsert: {
        _id: GLOBAL_STATE_ID,
        aclPending: true,
        processorPending: true,
        transcoderPending: true,
        requestedAt: new Date(),
        requestedByActions: ['startup'],
        generation: 1,
        appliedGeneration: 0,
        inProgress: false,
      },
    },
    { upsert: true },
  );
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function flagMissingOutputs(collection) {
  const state = await collection.findOne({ _id: GLOBAL_STATE_ID });
  const missingTargets = [];
  if (!(await fileExists(aclOutputPath)) && !state?.aclPending) {
    missingTargets.push('acl');
  }
  if (!(await fileExists(processorOutputPath)) && !state?.processorPending) {
    missingTargets.push('processor');
  }
  if (!(await fileExists(transcoderOutputPath)) && !state?.transcoderPending) {
    missingTargets.push('transcoder');
  }
  if (!missingTargets.length) return;

  const setOps = { requestedAt: new Date() };
  if (missingTargets.includes('acl')) {
    setOps.aclPending = true;
  }
  if (missingTargets.includes('processor')) {
    setOps.processorPending = true;
  }
  if (missingTargets.includes('transcoder')) {
    setOps.transcoderPending = true;
  }

  await collection.updateOne(
    { _id: GLOBAL_STATE_ID },
    {
      $set: setOps,
      $inc: { generation: 1 },
      $addToSet: { requestedByActions: 'missing-output' },
      $setOnInsert: {
        _id: GLOBAL_STATE_ID,
        appliedGeneration: 0,
        inProgress: false,
      },
    },
    { upsert: true },
  );
}

async function loadRuntimeData(db) {
  const [devices, agentBindings, cameraBindings, cameras] = await Promise.all([
    db
      .collection('devices')
      .find(
        { status: { $ne: 'revoked' } },
        { projection: { tenantId: 1, deviceId: 1, mqttIdentityEnabled: 1 } },
      )
      .toArray(),
    db
      .collection('device_agent_bindings')
      .find({}, { projection: { tenantId: 1, deviceId: 1, agentId: 1 } })
      .toArray(),
    db
      .collection('device_camera_bindings')
      .find({}, { projection: { tenantId: 1, deviceId: 1, cameraId: 1, agentId: 1, siteId: 1 } })
      .toArray(),
    db
      .collection('cameras')
      .find(
        {},
        {
          projection: {
            tenantId: 1,
            id: 1,
            cameraId: 1,
            agentId: 1,
            permitted: 1,
            streamPolicy: 1,
          },
        },
      )
      .toArray(),
  ]);
  return { devices, agentBindings, cameraBindings, cameras };
}

async function writeIfChanged(targetPath, content) {
  let current = null;
  try {
    current = await fs.readFile(targetPath, 'utf8');
  } catch {
    current = null;
  }

  if (current === content) {
    return false;
  }

  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp`;
  await fs.writeFile(tempPath, content, 'utf8');
  await fs.rename(tempPath, targetPath);
  return true;
}

async function resolveComposeProjectName() {
  if (composeProjectName) {
    return composeProjectName;
  }

  const selfId = clean(os.hostname());
  if (!selfId) {
    return '';
  }

  // Resolved outside the try so a failed dockerode load propagates instead of being
  // swallowed as "no compose project", exactly as a failed static import would have.
  const docker = await getDocker();
  try {
    const inspect = await docker.getContainer(selfId).inspect();
    composeProjectName = clean(inspect?.Config?.Labels?.['com.docker.compose.project']);
    status.lastProjectName = composeProjectName || null;
  } catch {
    composeProjectName = '';
  }

  return composeProjectName;
}

async function restartService(serviceName) {
  const labels = [`com.docker.compose.service=${serviceName}`];
  const project = await resolveComposeProjectName();
  if (project) {
    labels.push(`com.docker.compose.project=${project}`);
  }

  const docker = await getDocker();
  const containers = await docker.listContainers({
    all: true,
    filters: { label: labels },
  });
  for (const info of containers) {
    await docker.getContainer(info.Id).restart();
  }
  return containers.length;
}

async function claimState(collection, state) {
  const result = await collection.findOneAndUpdate(
    {
      _id: GLOBAL_STATE_ID,
      inProgress: false,
      generation: state.generation,
    },
    {
      $set: { inProgress: true },
    },
    { returnDocument: 'after' },
  );
  return result;
}

async function markSuccess(collection, state, processedTargets) {
  const now = new Date();
  const setOps = {
    inProgress: false,
    appliedGeneration: state.generation,
    lastSuccessAt: now,
    lastFailureReason: null,
    requestedByActions: [],
  };
  if (processedTargets.includes('acl')) {
    setOps.aclPending = false;
  }
  if (processedTargets.includes('processor')) {
    setOps.processorPending = false;
  }
  if (processedTargets.includes('transcoder')) {
    setOps.transcoderPending = false;
  }

  const cleared = await collection.updateOne(
    { _id: GLOBAL_STATE_ID, generation: state.generation },
    {
      $set: setOps,
      $unset: { lastFailureAt: 1 },
    },
  );

  if (!cleared.matchedCount) {
    await collection.updateOne(
      { _id: GLOBAL_STATE_ID },
      {
        $set: {
          inProgress: false,
          appliedGeneration: state.generation,
          lastSuccessAt: now,
          lastFailureReason: null,
        },
        $unset: { lastFailureAt: 1 },
      },
    );
  }
}

async function markFailure(collection, state, error) {
  await collection.updateOne(
    { _id: GLOBAL_STATE_ID, generation: state.generation },
    {
      $set: {
        inProgress: false,
        lastFailureAt: new Date(),
        lastFailureReason: error instanceof Error ? error.stack || error.message : String(error),
      },
    },
  );
}

async function runOnce(db) {
  const collection = db.collection('runtime_config_refresh_states');
  const state = await collection.findOne({ _id: GLOBAL_STATE_ID });
  updateHealthStatus(state);

  if (!state || state.inProgress) {
    return;
  }
  const pendingTargets = [
    ...(state.aclPending ? ['acl'] : []),
    ...(state.processorPending ? ['processor'] : []),
    ...(state.transcoderPending ? ['transcoder'] : []),
  ];
  const shouldReconcile =
    !pendingTargets.length && reconcileMs > 0 && Date.now() - lastFullReconcileAt >= reconcileMs;

  if (!pendingTargets.length && !shouldReconcile) {
    return;
  }

  if (pendingTargets.length) {
    const requestedAt = toDate(state.requestedAt);
    if (requestedAt && Date.now() - requestedAt.getTime() < debounceMs) {
      return;
    }

    const claimed = await claimState(collection, state);
    if (!claimed) {
      return;
    }
  }

  const data = await loadRuntimeData(db);
  const restartTargets = [];
  const processedTargets = pendingTargets.length
    ? pendingTargets
    : ['acl', 'processor', 'transcoder'];
  const changed = {};

  try {
    if (processedTargets.includes('acl')) {
      const renderedAcl = renderMqttAclDocument(data, {
        internalAclMode: process.env.MQTT_ACL_INTERNAL_MODE,
        internalAclStrict: process.env.MQTT_ACL_INTERNAL_STRICT,
        internalUsers: clean(process.env.MQTT_ACL_INTERNAL_USERS)
          ? process.env.MQTT_ACL_INTERNAL_USERS.split(',').map((entry) => clean(entry))
          : undefined,
        bridgeUser: process.env.MQTT_USERNAME_MQTT_BRIDGE,
        signalingUser: process.env.MQTT_USERNAME_SIGNALING,
        processorUser: process.env.MQTT_USERNAME_PROCESSOR,
      });
      const didChange = await writeIfChanged(aclOutputPath, renderedAcl.text);
      changed.acl = {
        changed: didChange,
        users: renderedAcl.summary.length,
      };
      if (didChange) {
        restartTargets.push('acl');
      }
    }

    if (processedTargets.includes('processor')) {
      const renderedProcessor = renderProcessorCameraManifest(
        { cameras: data.cameras },
        { sdPathTemplate: processorSdPathTemplate },
      );
      const didChange = await writeIfChanged(processorOutputPath, renderedProcessor.text);
      changed.processor = {
        changed: didChange,
        cameras: renderedProcessor.summary.cameras,
      };
      if (didChange) {
        restartTargets.push('processor');
      }
    }

    if (processedTargets.includes('transcoder')) {
      const renderedTranscoder = renderLiveTranscoderManifest(
        { cameras: data.cameras },
        {
          sourcePathTemplate: transcoderSourcePathTemplate,
          targetPathTemplate: transcoderTargetPathTemplate,
          sdH264Enabled: sdH264TranscodeEnabled,
          sdH264SourcePathTemplate,
          sdH264TargetPathTemplate,
        },
      );
      const didChange = await writeIfChanged(transcoderOutputPath, renderedTranscoder.text);
      changed.transcoder = {
        changed: didChange,
        cameras: renderedTranscoder.summary.cameras,
      };
      if (didChange) {
        restartTargets.push('transcoder');
      }
    }

    if (restartTargets.includes('acl')) {
      await restartService(mqttServiceName);
    }
    if (restartTargets.includes('processor')) {
      await restartService(processorServiceName);
    }
    if (restartTargets.includes('transcoder')) {
      await restartService(transcoderServiceName);
    }

    await markSuccess(collection, state, processedTargets);
    await refreshHealthStatus(collection);
    if (!pendingTargets.length) {
      console.log(
        JSON.stringify({
          event: 'runtime_config_reconciled',
          changed,
          restartTargets,
        }),
      );
    }
    lastFullReconcileAt = Date.now();
    status.lastRunAt = new Date().toISOString();
    status.lastRunGeneration = pendingTargets.length ? (state.generation ?? null) : null;
    status.lastRunTargets = [...restartTargets];
    status.lastRunChanged = changed;
    status.lastSuccessAt = new Date().toISOString();
    status.lastFailureAt = null;
    status.lastFailureReason = null;
  } catch (error) {
    if (pendingTargets.length) {
      await markFailure(collection, state, error);
      await refreshHealthStatus(collection);
    } else {
      console.error(
        JSON.stringify({
          event: 'runtime_config_reconcile_failed',
          error: error instanceof Error ? error.stack || error.message : String(error),
        }),
      );
    }
    status.lastRunAt = new Date().toISOString();
    status.lastRunGeneration = pendingTargets.length ? (state.generation ?? null) : null;
    status.lastRunTargets = [];
    status.lastRunChanged = changed;
    status.lastFailureAt = new Date().toISOString();
    status.lastFailureReason =
      error instanceof Error ? error.stack || error.message : String(error);
  }
}

function startHealthServer() {
  const server = http.createServer((_req, res) => {
    res.writeHead(status.healthOk ? 200 : 503, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify(
        {
          ok: status.healthOk,
          pollMs,
          debounceMs,
          maxPendingMs,
          ...status,
        },
        null,
        2,
      ),
    );
  });
  server.listen(httpPort, '0.0.0.0');
}

async function main() {
  const db = await connectMongo();
  const collection = db.collection('runtime_config_refresh_states');
  await ensureStateDocument(collection);
  await flagMissingOutputs(collection);
  await refreshHealthStatus(collection);
  startHealthServer();

  while (true) {
    status.lastPollAt = new Date().toISOString();
    await flagMissingOutputs(collection);
    await refreshHealthStatus(collection);
    await runOnce(db);
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

main().catch((error) => {
  status.lastFailureAt = new Date().toISOString();
  status.lastFailureReason = error instanceof Error ? error.stack || error.message : String(error);
  status.healthOk = false;
  status.healthReason = 'process-crash';
  console.error(status.lastFailureReason);
  process.exit(1);
});
