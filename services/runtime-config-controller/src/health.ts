import http from 'node:http';
import type { RuntimeConfigStatus } from '@veyviz/runtime-config';
import { buildControllerHealth } from './status';
import type { RuntimeConfigController } from './controller';
import type { CameraAiHdDelivery, CameraSdMode } from './authority-store';
import { timingSafeEqual } from 'node:crypto';

export interface HealthServerState {
  startedAt: string;
  lastStatus: RuntimeConfigStatus | null;
  lastFailureAt?: string | null;
  lastFailureReason?: string | null;
  controller?: RuntimeConfigController;
  reconcileNow?: () => Promise<void>;
  sdDemandTickNow?: () => Promise<void>;
  internalToken?: string;
  sdDemandInternalToken?: string;
}

export function createHealthServer(state: HealthServerState): http.Server {
  return http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/runtime-config/status') {
      if (!authorized(req, state.internalToken)) return writeUnauthorized(res);
      if (!state.controller) {
        writeJson(res, 503, { ok: false, error: 'runtime_config_controller_not_ready' });
        return;
      }
      void Promise.all([
        state.controller.getAuthoritativeStatus(),
        state.controller.getAuthoritativeRequest(),
      ])
        .then(([status, request]) =>
          writeJson(res, 200, {
            ok: Boolean(status),
            request,
            status,
            lastFailureAt: state.lastFailureAt ?? null,
            lastFailureReason: state.lastFailureReason ?? null,
          }),
        )
        .catch((error) => writeError(res, error));
      return;
    }

    if (req.method === 'POST' && req.url === '/runtime-config/sd-demand/reconcile') {
      if (!authorized(req, state.sdDemandInternalToken)) return writeUnauthorized(res);
      if (!state.sdDemandTickNow) {
        writeJson(res, 503, { ok: false, error: 'sd_demand_disabled' });
        return;
      }
      // Signaling notifies after persisting authorized demand. Counts are read
      // from the existing authority; callers cannot supply a desired SD state.
      void state
        .sdDemandTickNow()
        .then(() => writeJson(res, 200, { ok: true }))
        .catch((error) => writeError(res, error));
      return;
    }

    if (req.method === 'POST' && req.url === '/runtime-config/request') {
      if (!authorized(req, state.internalToken)) return writeUnauthorized(res);
      void readJsonBody(req)
        .then(async (body) => {
          if (!state.controller || !state.reconcileNow) {
            writeJson(res, 503, {
              ok: false,
              error: 'runtime_config_controller_not_ready',
            });
            return;
          }
          const request = await state.controller.requestRefresh({
            targets: Array.isArray(body.targets) ? body.targets : [],
            action: typeof body.action === 'string' ? body.action : 'unknown',
            mode:
              body.mode === 'shadow' || body.mode === 'suspend' || body.mode === 'enforce'
                ? body.mode
                : 'enforce',
            requestId: typeof body.requestId === 'string' ? body.requestId : undefined,
          });
          // The versioned authority write and MQTT publication are already
          // durable. Do not hold the operator request open for workload
          // reconciliation, which can exceed the Gateway timeout.
          void state.reconcileNow().catch((error) =>
            logReconcileFailed(error, {
              action: typeof body.action === 'string' ? body.action : 'unknown',
              requestId: typeof body.requestId === 'string' ? body.requestId : undefined,
            }),
          );
          writeJson(res, 202, {
            ok: true,
            request,
            status: state.lastStatus,
          });
        })
        .catch((error) => {
          writeJson(res, 400, {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        });
      return;
    }

    if (req.method === 'POST' && req.url === '/runtime-config/topology-snapshots') {
      if (!authorized(req, state.internalToken)) return writeUnauthorized(res);
      void readJsonBody(req)
        .then(async (body) => {
          if (!state.controller) {
            writeJson(res, 503, { ok: false, error: 'runtime_config_controller_not_ready' });
            return;
          }
          const result = await state.controller.publishTopologySnapshot({
            tenantId: typeof body.tenantId === 'string' ? body.tenantId : '',
            version: typeof body.version === 'number' ? body.version : Number.NaN,
            sourceEventId: typeof body.sourceEventId === 'string' ? body.sourceEventId : '',
            observedAt: typeof body.observedAt === 'string' ? body.observedAt : undefined,
            snapshot:
              body.snapshot && typeof body.snapshot === 'object' ? (body.snapshot as never) : {},
          });
          writeJson(res, result.idempotent ? 200 : 202, { ok: true, result });
        })
        .catch((error) => writeError(res, error));
      return;
    }

    if (req.method === 'POST' && req.url === '/runtime-config/camera-stream-policies/query') {
      if (!authorized(req, state.internalToken)) return writeUnauthorized(res);
      void readJsonBody(req)
        .then(async (body) => {
          if (!state.controller) {
            writeJson(res, 503, { ok: false, error: 'runtime_config_controller_not_ready' });
            return;
          }
          const records = await state.controller.listCameraStreamPolicies(
            typeof body.tenantId === 'string' ? body.tenantId : '',
          );
          writeJson(res, 200, {
            ok: true,
            result: records.map((record) => ({
              id: record.cameraRecordId,
              cameraId: record.cameraId,
              agentId: record.agentId,
              streamPolicy: {
                sdEnabled: record.sdEnabled,
                ...(record.sdCloudEnabled !== undefined
                  ? { sdCloudEnabled: record.sdCloudEnabled }
                  : {}),
                aiHdEnabled: record.aiHdEnabled,
                sdMode: record.sdMode,
                aiHdDelivery: record.aiHdDelivery,
                ...(record.aiHdAllowedClients
                  ? { aiHdAllowedClients: record.aiHdAllowedClients }
                  : {}),
                version: record.version,
                updatedAt: record.updatedAt,
                updatedBy: record.updatedBy,
                publication: record.publication,
              },
            })),
          });
        })
        .catch((error) => writeError(res, error));
      return;
    }
    /**
     * The runtime-config half of a tenant purge. `services/topology` calls this from inside
     * `topology.tenant.purge`; see `tenant-purge.ts` for why the caller is topology and not the
     * tenancy purge driver.
     *
     * ALWAYS 200, WITH THE RESULT IN THE BODY. A refusal is a `{ok: false, reason}` the purge step
     * has to read and record, not an HTTP fault: relaying it as 4xx/5xx would make "this store
     * refused" and "this controller is unreachable" the same fact at the caller, and only one of
     * those may spend an attempt.
     *
     * The reconcile is fired and not awaited, exactly as the stream-policy route does. Deleting the
     * snapshot is what removes a purged tenant's devices from the rendered MQTT ACL; the reconcile
     * is when the render catches up, and the periodic loop gets there anyway.
     */
    if (req.method === 'POST' && req.url === '/runtime-config/tenant-purge') {
      if (!authorized(req, state.internalToken)) return writeUnauthorized(res);
      void readJsonBody(req)
        .then(async (body) => {
          if (!state.controller) {
            writeJson(res, 503, { ok: false, error: 'runtime_config_controller_not_ready' });
            return;
          }
          const result = await state.controller.purgeTenant(
            typeof body.tenantId === 'string' ? body.tenantId : '',
          );
          if (result.ok) {
            void state.reconcileNow?.().catch((error) => logReconcileFailed(error, {}));
          }
          writeJson(res, 200, { ok: true, result });
        })
        .catch((error) => writeError(res, error));
      return;
    }

    if (req.method === 'POST' && req.url === '/runtime-config/camera-stream-policies') {
      if (!authorized(req, state.internalToken)) return writeUnauthorized(res);
      void readJsonBody(req)
        .then(async (body) => {
          if (!state.controller || !state.reconcileNow) {
            writeJson(res, 503, { ok: false, error: 'runtime_config_controller_not_ready' });
            return;
          }
          const result = await state.controller.setCameraStreamPolicy({
            tenantId: typeof body.tenantId === 'string' ? body.tenantId : '',
            cameraId: typeof body.cameraId === 'string' ? body.cameraId : '',
            aiHdEnabled: body.aiHdEnabled as boolean,
            ...(body.expectedVersion !== undefined ? {expectedVersion: body.expectedVersion as number} : {}),
            ...(typeof body.sdMode === 'string' ? { sdMode: body.sdMode as CameraSdMode } : {}),
            // Forwarded on PRESENCE, not on type: the authority store's
            // assertAiHdDirectFeedInput is the one validator, and it can only reject a
            // bad shape it actually receives. Gating on typeof/Array.isArray here dropped
            // a present-but-wrong-typed value to undefined, so a malformed update slipped
            // past the validator and silently kept the old authorization values.
            ...('aiHdDelivery' in body
              ? { aiHdDelivery: body.aiHdDelivery as CameraAiHdDelivery }
              : {}),
            actorId: typeof body.actorId === 'string' ? body.actorId : '',
            // Forwarded unvalidated on purpose: the authority store is the one validator.
            // `aiHdDelivery` is deliberately not forwarded raw here: it is already carried
            // above as a typed conditional spread, and forwarding it a second time made the
            // same field arrive both typed and untyped.
            aiHdAllowedClients: body.aiHdAllowedClients,
          });
          // Policy persistence and MQTT publication complete inside
          // setCameraStreamPolicy. Reconciliation is follow-up work and must
          // not hold the operator request open past the Gateway timeout.
          void state.reconcileNow().catch((error) =>
            logReconcileFailed(error, {
              tenantId: typeof body.tenantId === 'string' ? body.tenantId : undefined,
              cameraId: result.cameraId,
            }),
          );
          writeJson(res, 200, {
            ok: true,
            result: {
              id: result.cameraRecordId,
              cameraId: result.cameraId,
              agentId: result.agentId,
              streamPolicy: {
                sdEnabled: result.sdEnabled,
                ...(result.sdCloudEnabled !== undefined
                  ? { sdCloudEnabled: result.sdCloudEnabled }
                  : {}),
                aiHdEnabled: result.aiHdEnabled,
                sdMode: result.sdMode,
                aiHdDelivery: result.aiHdDelivery,
                ...(result.aiHdAllowedClients
                  ? { aiHdAllowedClients: result.aiHdAllowedClients }
                  : {}),
                version: result.version,
                updatedAt: result.updatedAt,
                updatedBy: result.updatedBy,
              },
            },
          });
        })
        .catch((error) => writeError(res, error));
      return;
    }

    const health = buildControllerHealth({
      startedAt: state.startedAt,
      lastStatus: state.lastStatus,
      lastFailureAt: state.lastFailureAt,
      lastFailureReason: state.lastFailureReason,
    });
    writeJson(res, health.ok ? 200 : 503, health);
  });
}

function logReconcileFailed(error: unknown, context: Record<string, unknown>): void {
  console.warn(
    JSON.stringify({
      event: 'runtime_config_reconcile_failed',
      ...context,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}

function authorized(req: http.IncomingMessage, expected?: string) {
  if (!expected) return false;
  const supplied = req.headers['x-veyviz-internal-token'];
  if (typeof supplied !== 'string') return false;
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  return (
    expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes)
  );
}

function writeUnauthorized(res: http.ServerResponse) {
  writeJson(res, 401, { ok: false, error: 'runtime_config_internal_auth_required' });
}

function writeError(res: http.ServerResponse, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const status = /version_conflict/.test(message) ? 409 : /camera_not_found/.test(message)
    ? 404
    : /tenant_mismatch|version_(invalid|stale)|required|_invalid$/.test(message)
      ? 400
      : 503;
  writeJson(res, status, { ok: false, error: message });
}

function writeJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { 'content-type': 'application/json' });
  res.end(`${JSON.stringify(body, null, 2)}\n`);
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    req.on('error', reject);
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch (error) {
        reject(error);
      }
    });
  });
}
