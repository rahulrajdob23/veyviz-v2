import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes, randomUUID } from 'crypto';
import type { ClientSession, Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { CertificateRevocationEntity } from '../models/certificate-revocation.model';
import { DeviceAgentBindingEntity } from '../models/device-agent-binding.model';
import { DeviceBootstrapTokenEntity } from '../models/device-bootstrap-token.model';
import { DeviceCameraBindingEntity } from '../models/device-camera-binding.model';
import { DeviceCertificateEntity } from '../models/device-certificate.model';
import { DeviceEntity } from '../models/device.model';
import { IamPermissionEntity } from '../models/iam-permission.model';
import { IamPrincipalBindingEntity } from '../models/iam-principal-binding.model';
import { IamRoleEntity } from '../models/iam-role.model';
import { IamRolePermissionEntity } from '../models/iam-role-permission.model';
import { SiteEntity } from '../models/site.model';
import { DeviceCaService } from './device-ca.service';
import { PolicyAuditService } from './policy-audit.service';
import { RuntimeConfigRefreshService } from './runtime-config-refresh.service';

export type DeviceMappingViolationReason =
  | 'missing_device_id'
  | 'ambiguous_device_id'
  | 'unknown_device'
  | 'device_camera_not_allowed'
  | 'device_agent_not_allowed'
  | 'payload_userprop_device_mismatch'
  | 'untrusted_payload_device_id';

export type DeviceLiveIngestDecision = {
  allowed: boolean;
  reason?: DeviceMappingViolationReason;
  normalizedDeviceId?: string;
  resolvedBy: 'none' | 'camera_binding' | 'agent_binding';
};

export type DeviceHeartbeatIngestDecision = {
  allowed: boolean;
  reason?: DeviceMappingViolationReason;
  normalizedDeviceId?: string;
  resolvedBy: 'none' | 'agent_binding';
};

export type DeviceRtspPublishRequest = {
  agentId: string;
  cameraId: string;
  variant: 'sd' | 'hd_hevc' | 'hd_ai' | 'hd_source';
};

export type DeviceAuthorizedRtspPublishStream = {
  tenantId: string;
  deviceId: string;
  siteId: string;
  agentId: string;
  cameraId: string;
  variant: 'sd' | 'hd_hevc' | 'hd_ai' | 'hd_source';
  path: string;
};

const DEVICE_RUNTIME_PERMISSION_KEYS = [
  'device.csr.execute',
  'device.cert_rotation.execute',
  'device.rtsp_publish.execute',
] as const;

@Injectable()
export class DevicesService {
  private readonly logger = new Logger(DevicesService.name);

  constructor(
    @InjectModel(DeviceEntity.name)
    private readonly deviceModel: Model<DeviceEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(SiteEntity.name)
    private readonly siteModel: Model<SiteEntity>,
    @InjectModel(DeviceAgentBindingEntity.name)
    private readonly deviceAgentBindingModel: Model<DeviceAgentBindingEntity>,
    @InjectModel(DeviceCameraBindingEntity.name)
    private readonly deviceCameraBindingModel: Model<DeviceCameraBindingEntity>,
    @InjectModel(DeviceCertificateEntity.name)
    private readonly certModel: Model<DeviceCertificateEntity>,
    @InjectModel(CertificateRevocationEntity.name)
    private readonly certRevocationModel: Model<CertificateRevocationEntity>,
    @InjectModel(DeviceBootstrapTokenEntity.name)
    private readonly bootstrapTokenModel: Model<DeviceBootstrapTokenEntity>,
    @InjectModel(IamPermissionEntity.name)
    private readonly iamPermissionModel: Model<IamPermissionEntity>,
    @InjectModel(IamRoleEntity.name)
    private readonly iamRoleModel: Model<IamRoleEntity>,
    @InjectModel(IamRolePermissionEntity.name)
    private readonly iamRolePermissionModel: Model<IamRolePermissionEntity>,
    @InjectModel(IamPrincipalBindingEntity.name)
    private readonly iamPrincipalBindingModel: Model<IamPrincipalBindingEntity>,
    private readonly deviceCa: DeviceCaService,
    private readonly audit: PolicyAuditService,
    private readonly runtimeConfigRefresh: RuntimeConfigRefreshService,
  ) {}

  async list(tenantId: string, limit = 200) {
    const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(Math.trunc(limit), 500)) : 200;
    const rows = await this.deviceModel
      .find({ tenantId })
      .sort({ lastSeen: -1, updatedAt: -1, deviceId: 1 })
      .limit(safeLimit)
      .lean()
      .exec();
    return { data: rows };
  }

  async get(tenantId: string, deviceIdRaw: string) {
    const deviceId = deviceIdRaw.trim();
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    const row = await this.deviceModel.findOne({ tenantId, deviceId }).lean().exec();
    return { data: row ?? null };
  }

  async listCertificates(tenantId: string, deviceId: string, includeRevoked = true) {
    const query: Record<string, unknown> = { tenantId, deviceId };
    if (!includeRevoked) {
      query.revokedAt = { $exists: false };
    }
    const rows = (await this.certModel
      .find(query)
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as Array<DeviceCertificateEntity>;
    return {
      data: rows.map((row) => this.toCertificateResponse(row, false)),
    };
  }

  async getActiveCertificate(tenantId: string, deviceId: string) {
    const certificate = await this.findActiveCertificate(tenantId, deviceId);
    if (!certificate) {
      throw new NotFoundException('active certificate not found');
    }
    return {
      data: this.toCertificateResponse(certificate, true),
    };
  }

  async getCertificateAuthorityBundle(tenantId: string) {
    const data = await this.deviceCa.getAuthorityBundle(tenantId);
    return { data };
  }

  async enroll(tenantId: string, body: Record<string, unknown>, actorId = 'system') {
    const deviceId = String(body.deviceId ?? '').trim();
    if (!deviceId) throw new BadRequestException('deviceId is required');
    const mqttIdentityEnabled =
      typeof body.mqttIdentityEnabled === 'boolean' ? body.mqttIdentityEnabled : true;
    const requestedMqttUsername =
      typeof body.mqttUsername === 'string' ? body.mqttUsername.trim() : '';
    if (mqttIdentityEnabled && requestedMqttUsername && requestedMqttUsername !== deviceId) {
      throw new BadRequestException(
        'mqttUsername must match deviceId when MQTT mTLS identity is enabled',
      );
    }

    const payload = {
      tenantId,
      deviceId,
      status: typeof body.status === 'string' ? body.status : 'active',
      siteId: typeof body.siteId === 'string' ? body.siteId.trim() : undefined,
      cameraId: typeof body.cameraId === 'string' ? body.cameraId.trim() : undefined,
      fingerprint: typeof body.fingerprint === 'string' ? body.fingerprint.trim() : undefined,
      mqttIdentityEnabled,
      // Broker identity is derived from the device certificate CN, which is always deviceId.
      mqttUsername: mqttIdentityEnabled ? deviceId : undefined,
      mqttCredentialVersion:
        typeof body.mqttCredentialVersion === 'number' &&
        Number.isFinite(body.mqttCredentialVersion)
          ? Math.max(0, Math.floor(body.mqttCredentialVersion))
          : undefined,
      lastSeen: new Date(),
    };

    const device = await this.deviceModel
      .findOneAndUpdate({ tenantId, deviceId }, payload, {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
      })
      .lean()
      .exec();
    await this.ensureDeviceRuntimePermissions(tenantId, deviceId);

    await Promise.all([
      this.audit.record({
        tenantId,
        actorId,
        action: 'device.enroll',
        decision: 'allow',
        context: { deviceId, siteId: payload.siteId, cameraId: payload.cameraId },
      }),
      this.runtimeConfigRefresh.requestAclRefresh('device.enroll'),
    ]);

    return { data: device };
  }

  async getMappings(tenantId: string, deviceIdRaw: string) {
    const deviceId = deviceIdRaw.trim();
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    const exists = await this.deviceModel
      .exists({
        tenantId,
        deviceId,
      })
      .exec();
    if (!exists) {
      return {
        data: {
          deviceId,
          agents: [],
          cameras: [],
        },
      };
    }
    return this.buildMappingsResponse(tenantId, deviceId);
  }

  async replaceMappings(
    tenantId: string,
    deviceIdRaw: string,
    body: Record<string, unknown>,
    actorId = 'system',
  ) {
    const deviceId = deviceIdRaw.trim();
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    await this.requireKnownDevice(tenantId, deviceId);
    const agentIds = this.readAgentIds(body);
    const cameras = this.readCameraMappings(body);
    await this.assertKnownAgentIds(tenantId, agentIds);
    await this.assertKnownCameraMappings(tenantId, cameras);
    await this.assertNoCameraOwnershipConflicts(tenantId, deviceId, cameras);
    await this.replaceMappingsAtomic(tenantId, deviceId, agentIds, cameras);

    await Promise.all([
      this.audit.record({
        tenantId,
        actorId,
        action: 'device.mapping.replace',
        decision: 'allow',
        context: {
          deviceId,
          agents: agentIds.length,
          cameras: cameras.length,
        },
      }),
      this.runtimeConfigRefresh.requestAclRefresh('device.mapping.replace'),
    ]);

    return this.buildMappingsResponse(tenantId, deviceId);
  }

  private async replaceMappingsAtomic(
    tenantId: string,
    deviceId: string,
    agentIds: string[],
    cameras: Array<{ cameraId: string; agentId?: string; siteId?: string }>,
  ) {
    const session = await this.deviceModel.db.startSession();
    try {
      await session.withTransaction(async () => {
        await this.deleteAndInsertMappings(tenantId, deviceId, agentIds, cameras, session);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/Transaction numbers are only allowed|replica set|standalone/i.test(message)) {
        throw new ServiceUnavailableException(
          'replaceMappings requires MongoDB transaction support; use add/remove mapping operations until the deployment is running with replica set transactions',
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  private async deleteAndInsertMappings(
    tenantId: string,
    deviceId: string,
    agentIds: string[],
    cameras: Array<{ cameraId: string; agentId?: string; siteId?: string }>,
    session?: ClientSession,
  ) {
    await Promise.all([
      this.deviceAgentBindingModel.deleteMany({ tenantId, deviceId }, { session }).exec(),
      this.deviceCameraBindingModel.deleteMany({ tenantId, deviceId }, { session }).exec(),
    ]);

    if (agentIds.length) {
      await this.deviceAgentBindingModel.insertMany(
        agentIds.map((agentId) => ({ tenantId, deviceId, agentId })),
        { ordered: false, session },
      );
    }
    if (cameras.length) {
      await this.deviceCameraBindingModel.insertMany(
        cameras.map((camera) => ({
          tenantId,
          deviceId,
          cameraId: camera.cameraId,
          agentId: camera.agentId,
          siteId: camera.siteId,
        })),
        { ordered: false, session },
      );
    }
  }

  async addAgentMappings(
    tenantId: string,
    deviceIdRaw: string,
    body: Record<string, unknown>,
    actorId = 'system',
  ) {
    const deviceId = deviceIdRaw.trim();
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    await this.requireKnownDevice(tenantId, deviceId);
    const agentIds = this.readAgentIds(body);
    if (!agentIds.length) {
      throw new BadRequestException('agentIds is required');
    }
    await this.assertKnownAgentIds(tenantId, agentIds);

    await Promise.all(
      agentIds.map((agentId) =>
        this.deviceAgentBindingModel
          .updateOne(
            { tenantId, deviceId, agentId },
            { $set: { tenantId, deviceId, agentId } },
            { upsert: true },
          )
          .exec(),
      ),
    );

    await Promise.all([
      this.audit.record({
        tenantId,
        actorId,
        action: 'device.mapping.add_agents',
        decision: 'allow',
        context: {
          deviceId,
          agentIds,
        },
      }),
      this.runtimeConfigRefresh.requestAclRefresh('device.mapping.add_agents'),
    ]);

    return this.buildMappingsResponse(tenantId, deviceId);
  }

  async addCameraMappings(
    tenantId: string,
    deviceIdRaw: string,
    body: Record<string, unknown>,
    actorId = 'system',
  ) {
    const deviceId = deviceIdRaw.trim();
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    await this.requireKnownDevice(tenantId, deviceId);
    const cameras = this.readCameraMappings(body);
    if (!cameras.length) {
      throw new BadRequestException('cameras is required');
    }
    await this.assertKnownCameraMappings(tenantId, cameras);
    await this.assertNoCameraOwnershipConflicts(tenantId, deviceId, cameras);

    await Promise.all(
      cameras.map((camera) =>
        this.deviceCameraBindingModel
          .updateOne(
            { tenantId, deviceId, cameraId: camera.cameraId },
            {
              $set: {
                tenantId,
                deviceId,
                cameraId: camera.cameraId,
                agentId: camera.agentId,
                siteId: camera.siteId,
              },
            },
            { upsert: true },
          )
          .exec(),
      ),
    );

    await Promise.all([
      this.audit.record({
        tenantId,
        actorId,
        action: 'device.mapping.add_cameras',
        decision: 'allow',
        context: {
          deviceId,
          cameras: cameras.map((camera) => camera.cameraId),
        },
      }),
      this.runtimeConfigRefresh.requestAclRefresh('device.mapping.add_cameras'),
    ]);

    return this.buildMappingsResponse(tenantId, deviceId);
  }

  async removeAgentMapping(
    tenantId: string,
    deviceIdRaw: string,
    agentIdRaw: string,
    actorId = 'system',
  ) {
    const deviceId = deviceIdRaw.trim();
    const agentId = agentIdRaw.trim();
    if (!deviceId || !agentId) {
      throw new BadRequestException('deviceId and agentId are required');
    }
    await this.requireKnownDevice(tenantId, deviceId);
    await this.deviceAgentBindingModel.deleteOne({ tenantId, deviceId, agentId }).exec();

    await Promise.all([
      this.audit.record({
        tenantId,
        actorId,
        action: 'device.mapping.remove_agent',
        decision: 'allow',
        context: {
          deviceId,
          agentId,
        },
      }),
      this.runtimeConfigRefresh.requestAclRefresh('device.mapping.remove_agent'),
    ]);

    return this.buildMappingsResponse(tenantId, deviceId);
  }

  async removeCameraMapping(
    tenantId: string,
    deviceIdRaw: string,
    cameraIdRaw: string,
    actorId = 'system',
  ) {
    const deviceId = deviceIdRaw.trim();
    const cameraId = cameraIdRaw.trim();
    if (!deviceId || !cameraId) {
      throw new BadRequestException('deviceId and cameraId are required');
    }
    await this.requireKnownDevice(tenantId, deviceId);
    await this.deviceCameraBindingModel.deleteOne({ tenantId, deviceId, cameraId }).exec();

    await Promise.all([
      this.audit.record({
        tenantId,
        actorId,
        action: 'device.mapping.remove_camera',
        decision: 'allow',
        context: {
          deviceId,
          cameraId,
        },
      }),
      this.runtimeConfigRefresh.requestAclRefresh('device.mapping.remove_camera'),
    ]);

    return this.buildMappingsResponse(tenantId, deviceId);
  }

  async resolveMappings(tenantId: string, query: { agentId?: string; cameraId?: string }) {
    const agentId = typeof query.agentId === 'string' ? query.agentId.trim() : '';
    const cameraId = typeof query.cameraId === 'string' ? query.cameraId.trim() : '';
    if (!agentId && !cameraId) {
      throw new BadRequestException('agentId or cameraId is required');
    }

    const agentRows = agentId
      ? await this.deviceAgentBindingModel
          .find({ tenantId, agentId })
          .sort({ deviceId: 1 })
          .lean()
          .exec()
      : [];
    const cameraRows = cameraId
      ? await this.deviceCameraBindingModel
          .find({ tenantId, cameraId })
          .sort({ deviceId: 1 })
          .lean()
          .exec()
      : [];

    const allowedDeviceIds = Array.from(
      new Set([...agentRows.map((row) => row.deviceId), ...cameraRows.map((row) => row.deviceId)]),
    ).sort((a, b) => a.localeCompare(b));

    return {
      data: {
        query: {
          agentId: agentId || undefined,
          cameraId: cameraId || undefined,
        },
        allowedDeviceIds,
        agentBindings: agentRows.map((row) => ({
          deviceId: row.deviceId,
          agentId: row.agentId,
        })),
        cameraBindings: cameraRows.map((row) => ({
          deviceId: row.deviceId,
          cameraId: row.cameraId,
          agentId: row.agentId,
          siteId: row.siteId,
        })),
      },
    };
  }

  async listMappingViolations(tenantId: string, limit = 100) {
    return this.audit.listByAction(tenantId, 'device.mapping.ingest', limit);
  }

  async listCameraOwnershipConflicts(tenantId: string) {
    const bindings = (await this.deviceCameraBindingModel
      .find({ tenantId })
      .sort({ cameraId: 1, deviceId: 1 })
      .lean()
      .exec()) as Array<{
      deviceId?: string;
      cameraId?: string;
      agentId?: string;
      siteId?: string;
    }>;

    const grouped = new Map<
      string,
      Array<{
        deviceId: string;
        agentId?: string;
        siteId?: string;
      }>
    >();

    for (const row of bindings) {
      const cameraId = typeof row.cameraId === 'string' ? row.cameraId.trim() : '';
      const deviceId = typeof row.deviceId === 'string' ? row.deviceId.trim() : '';
      if (!cameraId || !deviceId) continue;
      const list = grouped.get(cameraId) ?? [];
      if (!list.some((entry) => entry.deviceId === deviceId)) {
        list.push({
          deviceId,
          agentId: typeof row.agentId === 'string' ? row.agentId.trim() || undefined : undefined,
          siteId: typeof row.siteId === 'string' ? row.siteId.trim() || undefined : undefined,
        });
      }
      grouped.set(cameraId, list);
    }

    const conflicts = [...grouped.entries()].filter(([, devices]) => devices.length > 1);
    if (!conflicts.length) {
      return { data: [] as Array<Record<string, unknown>> };
    }

    const deviceIds = Array.from(
      new Set(conflicts.flatMap(([, devices]) => devices.map((device) => device.deviceId))),
    );

    const devices = (await this.deviceModel
      .find({ tenantId, deviceId: { $in: deviceIds } })
      .lean()
      .exec()) as Array<{
      deviceId?: string;
      status?: string;
      lastSeen?: Date | string;
    }>;
    const deviceMeta = new Map<string, { status?: string; lastSeen?: string }>();
    for (const row of devices) {
      const rowDeviceId = typeof row.deviceId === 'string' ? row.deviceId.trim() : '';
      if (!rowDeviceId) continue;
      const lastSeen =
        row.lastSeen instanceof Date
          ? row.lastSeen.toISOString()
          : typeof row.lastSeen === 'string' && row.lastSeen.trim()
            ? new Date(row.lastSeen).toISOString()
            : undefined;
      deviceMeta.set(rowDeviceId, {
        status: typeof row.status === 'string' ? row.status : undefined,
        lastSeen,
      });
    }

    return {
      data: conflicts.map(([cameraId, owners]) => ({
        cameraId,
        devices: owners.map((owner) => ({
          deviceId: owner.deviceId,
          agentId: owner.agentId,
          siteId: owner.siteId,
          status: deviceMeta.get(owner.deviceId)?.status,
          lastSeen: deviceMeta.get(owner.deviceId)?.lastSeen,
        })),
      })),
    };
  }

  async authorizeRtspPublish(
    tenantId: string,
    deviceIdRaw: string,
    body: Record<string, unknown>,
    actorId = 'system',
  ) {
    const deviceId = deviceIdRaw.trim();
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    const device = await this.requireActiveDeviceWithCertificate(tenantId, deviceId);
    const requestedStreams = this.readRtspPublishRequests(body);
    if (!requestedStreams.length) {
      throw new BadRequestException('streams is required');
    }

    const agentIds = this.uniqueNonEmpty(requestedStreams.map((stream) => stream.agentId));
    const cameraIds = this.uniqueNonEmpty(requestedStreams.map((stream) => stream.cameraId));

    const [agentBindings, cameraBindings, cameras] = await Promise.all([
      this.deviceAgentBindingModel
        .find({
          tenantId,
          deviceId,
          agentId: { $in: agentIds },
        })
        .lean()
        .exec(),
      this.deviceCameraBindingModel
        .find({
          tenantId,
          deviceId,
        })
        .lean()
        .exec(),
      this.cameraModel
        .find({
          tenantId,
          $or: [{ id: { $in: cameraIds } }, { cameraId: { $in: cameraIds } }],
        })
        .lean()
        .exec(),
    ]);

    const allowedAgentIds = new Set(agentBindings.map((row) => row.agentId).filter(Boolean));
    const authorizedStreams: DeviceAuthorizedRtspPublishStream[] = [];

    for (const stream of requestedStreams) {
      const camera = this.resolveRtspCamera(cameras, stream);
      if (!camera) {
        throw new BadRequestException(
          `cameraId ${stream.cameraId} is not registered for agentId ${stream.agentId}`,
        );
      }

      const allowedByCamera = cameraBindings.some((binding) => {
        if (binding.cameraId !== camera.cameraId && binding.cameraId !== camera.id) {
          return false;
        }
        if (binding.agentId && binding.agentId !== camera.agentId) {
          return false;
        }
        if (binding.siteId && binding.siteId !== camera.siteId) {
          return false;
        }
        return true;
      });
      const allowedByAgent = allowedAgentIds.has(camera.agentId);
      if (!allowedByCamera && !allowedByAgent) {
        throw new ForbiddenException(
          `device ${deviceId} is not allowed to publish ${camera.agentId}/${camera.cameraId}`,
        );
      }

      authorizedStreams.push({
        tenantId,
        deviceId,
        siteId: camera.siteId,
        agentId: camera.agentId,
        cameraId: camera.cameraId,
        variant: stream.variant,
        path: this.toRtspPath(tenantId, camera.agentId, camera.cameraId, stream.variant),
      });
    }

    void this.audit
      .record({
        tenantId,
        actorId,
        action: 'device.rtsp.publish',
        decision: 'allow',
        context: {
          deviceId: device.deviceId,
          streams: authorizedStreams.map((stream) => ({
            agentId: stream.agentId,
            cameraId: stream.cameraId,
            variant: stream.variant,
            path: stream.path,
          })),
        },
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`device.rtsp.publish audit failed for ${device.deviceId}: ${message}`);
      });

    return {
      data: {
        deviceId,
        streams: authorizedStreams,
      },
    };
  }

  async listRtspPublishPaths(tenantId: string, deviceIdRaw: string) {
    const deviceId = deviceIdRaw.trim();
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    await this.requireKnownDevice(tenantId, deviceId);

    const [agentBindings, cameraBindings] = await Promise.all([
      this.deviceAgentBindingModel.find({ tenantId, deviceId }).lean().exec(),
      this.deviceCameraBindingModel.find({ tenantId, deviceId }).lean().exec(),
    ]);

    const boundAgentIds = this.uniqueNonEmpty(agentBindings.map((binding) => binding.agentId));
    const boundCameraIds = this.uniqueNonEmpty(cameraBindings.map((binding) => binding.cameraId));

    const cameraFilters: Record<string, unknown>[] = [];
    if (boundAgentIds.length) {
      cameraFilters.push({ agentId: { $in: boundAgentIds } });
    }
    if (boundCameraIds.length) {
      cameraFilters.push({
        $or: [{ id: { $in: boundCameraIds } }, { cameraId: { $in: boundCameraIds } }],
      });
    }
    if (!cameraFilters.length) {
      return {
        data: {
          deviceId,
          paths: [] as string[],
        },
      };
    }

    const candidateCameras = (await this.cameraModel
      .find({
        tenantId,
        $or: cameraFilters,
      })
      .lean()
      .exec()) as CameraEntity[];

    const paths = new Set<string>();
    for (const camera of candidateCameras) {
      const explicitCameraBinding = cameraBindings.some((binding) => {
        if (binding.cameraId !== camera.cameraId && binding.cameraId !== camera.id) {
          return false;
        }
        if (binding.agentId && binding.agentId !== camera.agentId) {
          return false;
        }
        if (binding.siteId && binding.siteId !== camera.siteId) {
          return false;
        }
        return true;
      });
      const explicitAgentBinding = boundAgentIds.includes(camera.agentId);
      if (!explicitCameraBinding && !explicitAgentBinding) {
        continue;
      }
      paths.add(this.toRtspPath(tenantId, camera.agentId, camera.cameraId, 'sd'));
      paths.add(this.toRtspPath(tenantId, camera.agentId, camera.cameraId, 'hd_source'));
      paths.add(this.toRtspPath(tenantId, camera.agentId, camera.cameraId, 'hd_ai'));
    }

    return {
      data: {
        deviceId,
        paths: [...paths].sort((left, right) => left.localeCompare(right)),
      },
    };
  }

  async revokeActiveCertificate(tenantId: string, deviceIdRaw: string, actorId = 'system') {
    const deviceId = deviceIdRaw.trim();
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }

    const active = await this.findActiveCertificate(tenantId, deviceId);
    if (!active?.serial) {
      throw new NotFoundException('active certificate not found');
    }

    const revokedAt = new Date();
    await this.revokeCertificate(tenantId, active.serial, actorId, 'manual_revocation', revokedAt);
    await this.audit.record({
      tenantId,
      actorId,
      action: 'device.certificate.revoke_active',
      decision: 'allow',
      context: {
        deviceId,
        serial: active.serial,
        revokedAt: revokedAt.toISOString(),
      },
    });

    return {
      data: {
        deviceId,
        serial: active.serial,
        revokedAt: revokedAt.toISOString(),
      },
    };
  }

  async deleteDevice(tenantId: string, deviceIdRaw: string, actorId = 'system') {
    const deviceId = deviceIdRaw.trim();
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    await this.requireKnownDevice(tenantId, deviceId);

    const summary = await this.deleteDeviceRecords(tenantId, deviceId);
    await Promise.all([
      this.audit.record({
        tenantId,
        actorId,
        action: 'device.delete',
        decision: 'allow',
        context: {
          deviceId,
          deletedDevice: summary.deletedDevice,
          deletedCertificates: summary.deletedCertificates,
          deletedBootstrapTokens: summary.deletedBootstrapTokens,
          deletedAgentBindings: summary.deletedAgentBindings,
          deletedCameraBindings: summary.deletedCameraBindings,
          deletedCertificateRevocations: summary.deletedCertificateRevocations,
          deletedIamBindings: summary.deletedIamBindings,
          deletedIamRolePermissions: summary.deletedIamRolePermissions,
          deletedIamRoles: summary.deletedIamRoles,
        },
      }),
      this.runtimeConfigRefresh.requestAclRefresh('device.delete'),
    ]);

    return {
      data: {
        deviceId,
        ...summary,
      },
    };
  }

  async evaluateLiveIngestMapping(input: {
    tenantId: string;
    deviceId?: string;
    userPropertyDeviceId?: string;
    cameraId: string;
    resolvedCameraId: string;
    resolvedCameraAlias?: string;
    agentId: string;
    resolvedAgentId: string;
    mode: 'audit' | 'enforce';
    deviceIdRequired: boolean;
  }): Promise<DeviceLiveIngestDecision> {
    const payloadDeviceId = typeof input.deviceId === 'string' ? input.deviceId.trim() : '';
    const userPropertyDeviceId =
      typeof input.userPropertyDeviceId === 'string' ? input.userPropertyDeviceId.trim() : '';
    const enforce = input.mode === 'enforce';
    const trustUserPropertyOnly = this.trustUserPropertyOnly();

    if (payloadDeviceId && userPropertyDeviceId && payloadDeviceId !== userPropertyDeviceId) {
      return {
        allowed: !enforce,
        reason: 'payload_userprop_device_mismatch',
        normalizedDeviceId: userPropertyDeviceId || payloadDeviceId,
        resolvedBy: 'none',
      };
    }

    if (trustUserPropertyOnly && !userPropertyDeviceId) {
      if (payloadDeviceId) {
        return {
          allowed: !enforce,
          reason: 'untrusted_payload_device_id',
          normalizedDeviceId: payloadDeviceId,
          resolvedBy: 'none',
        };
      }
      if (input.deviceIdRequired) {
        return {
          allowed: !enforce,
          reason: 'missing_device_id',
          resolvedBy: 'none',
        };
      }
    }

    const normalizedDeviceId = trustUserPropertyOnly
      ? userPropertyDeviceId
      : userPropertyDeviceId || payloadDeviceId;

    if (!normalizedDeviceId) {
      const inferred = await this.inferMappedDeviceForIngest(input);
      if (inferred.status === 'resolved') {
        return {
          allowed: true,
          normalizedDeviceId: inferred.deviceId,
          resolvedBy: inferred.resolvedBy,
        };
      }
      if (inferred.status === 'ambiguous') {
        return {
          allowed: !enforce || !input.deviceIdRequired,
          reason: 'ambiguous_device_id',
          resolvedBy: 'none',
        };
      }
      return {
        allowed: !enforce || !input.deviceIdRequired,
        reason: 'missing_device_id',
        resolvedBy: 'none',
      };
    }

    const knownDevice = await this.deviceModel
      .findOne({ tenantId: input.tenantId, deviceId: normalizedDeviceId })
      .lean()
      .exec();
    if (!knownDevice) {
      return {
        allowed: !enforce,
        reason: 'unknown_device',
        normalizedDeviceId,
        resolvedBy: 'none',
      };
    }

    const cameraCandidates = this.uniqueNonEmpty([
      input.cameraId,
      input.resolvedCameraId,
      input.resolvedCameraAlias,
    ]);
    const cameraBinding = await this.deviceCameraBindingModel
      .findOne({
        tenantId: input.tenantId,
        deviceId: normalizedDeviceId,
        cameraId: { $in: cameraCandidates },
      })
      .lean()
      .exec();
    if (cameraBinding) {
      return {
        allowed: true,
        normalizedDeviceId,
        resolvedBy: 'camera_binding',
      };
    }

    const agentCandidates = this.uniqueNonEmpty([input.agentId, input.resolvedAgentId]);
    const agentBinding = await this.deviceAgentBindingModel
      .findOne({
        tenantId: input.tenantId,
        deviceId: normalizedDeviceId,
        agentId: { $in: agentCandidates },
      })
      .lean()
      .exec();
    if (agentBinding) {
      return {
        allowed: true,
        normalizedDeviceId,
        resolvedBy: 'agent_binding',
      };
    }

    const hasAnyAgentBinding = await this.deviceAgentBindingModel
      .exists({
        tenantId: input.tenantId,
        deviceId: normalizedDeviceId,
      })
      .exec();
    const reason: DeviceMappingViolationReason = hasAnyAgentBinding
      ? 'device_agent_not_allowed'
      : 'device_camera_not_allowed';

    return {
      allowed: !enforce,
      reason,
      normalizedDeviceId,
      resolvedBy: 'none',
    };
  }

  async evaluateHeartbeatIngestMapping(input: {
    tenantId: string;
    agentId: string;
    resolvedAgentId?: string;
    deviceId?: string;
    userPropertyDeviceId?: string;
    mode: 'audit' | 'enforce';
    deviceIdRequired: boolean;
  }): Promise<DeviceHeartbeatIngestDecision> {
    const payloadDeviceId = typeof input.deviceId === 'string' ? input.deviceId.trim() : '';
    const userPropertyDeviceId =
      typeof input.userPropertyDeviceId === 'string' ? input.userPropertyDeviceId.trim() : '';
    const enforce = input.mode === 'enforce';
    const trustUserPropertyOnly = this.trustUserPropertyOnly();

    if (payloadDeviceId && userPropertyDeviceId && payloadDeviceId !== userPropertyDeviceId) {
      return {
        allowed: !enforce,
        reason: 'payload_userprop_device_mismatch',
        normalizedDeviceId: userPropertyDeviceId || payloadDeviceId,
        resolvedBy: 'none',
      };
    }

    if (trustUserPropertyOnly && !userPropertyDeviceId) {
      if (payloadDeviceId) {
        return {
          allowed: !enforce,
          reason: 'untrusted_payload_device_id',
          normalizedDeviceId: payloadDeviceId,
          resolvedBy: 'none',
        };
      }
      if (input.deviceIdRequired) {
        return {
          allowed: !enforce,
          reason: 'missing_device_id',
          resolvedBy: 'none',
        };
      }
    }

    const normalizedDeviceId = trustUserPropertyOnly
      ? userPropertyDeviceId
      : userPropertyDeviceId || payloadDeviceId;
    const agentCandidates = this.uniqueNonEmpty([input.agentId, input.resolvedAgentId]);

    if (!normalizedDeviceId) {
      const inferred = await this.inferMappedDeviceForHeartbeatIngest({
        tenantId: input.tenantId,
        agentCandidates,
      });
      if (inferred.status === 'resolved') {
        return {
          allowed: true,
          normalizedDeviceId: inferred.deviceId,
          resolvedBy: inferred.resolvedBy,
        };
      }
      if (inferred.status === 'ambiguous') {
        return {
          allowed: !enforce || !input.deviceIdRequired,
          reason: 'ambiguous_device_id',
          resolvedBy: 'none',
        };
      }
      return {
        allowed: !enforce || !input.deviceIdRequired,
        reason: 'missing_device_id',
        resolvedBy: 'none',
      };
    }

    const knownDevice = await this.deviceModel
      .findOne({ tenantId: input.tenantId, deviceId: normalizedDeviceId })
      .lean()
      .exec();
    if (!knownDevice) {
      return {
        allowed: !enforce,
        reason: 'unknown_device',
        normalizedDeviceId,
        resolvedBy: 'none',
      };
    }

    const agentBinding = await this.deviceAgentBindingModel
      .findOne({
        tenantId: input.tenantId,
        deviceId: normalizedDeviceId,
        agentId: { $in: agentCandidates },
      })
      .lean()
      .exec();
    if (agentBinding) {
      return {
        allowed: true,
        normalizedDeviceId,
        resolvedBy: 'agent_binding',
      };
    }

    return {
      allowed: !enforce,
      reason: 'device_agent_not_allowed',
      normalizedDeviceId,
      resolvedBy: 'none',
    };
  }

  private async inferMappedDeviceForIngest(input: {
    tenantId: string;
    cameraId: string;
    resolvedCameraId: string;
    resolvedCameraAlias?: string;
    agentId: string;
    resolvedAgentId: string;
  }): Promise<
    | { status: 'resolved'; deviceId: string; resolvedBy: 'camera_binding' | 'agent_binding' }
    | { status: 'ambiguous' }
    | { status: 'none' }
  > {
    const cameraCandidates = this.uniqueNonEmpty([
      input.cameraId,
      input.resolvedCameraId,
      input.resolvedCameraAlias,
    ]);
    const agentCandidates = this.uniqueNonEmpty([input.agentId, input.resolvedAgentId]);

    if (cameraCandidates.length) {
      const cameraRows = await this.deviceCameraBindingModel
        .find(
          {
            tenantId: input.tenantId,
            cameraId: { $in: cameraCandidates },
          },
          { deviceId: 1, agentId: 1, _id: 0 },
        )
        .lean()
        .exec();

      const filteredCameraRows =
        agentCandidates.length === 0
          ? cameraRows
          : cameraRows.filter((row) => {
              const rowAgentId = typeof row.agentId === 'string' ? row.agentId.trim() : '';
              if (!rowAgentId) return true;
              return agentCandidates.includes(rowAgentId);
            });
      const cameraDeviceIds = this.uniqueNonEmpty(
        filteredCameraRows.map((row) =>
          typeof row.deviceId === 'string' ? row.deviceId : undefined,
        ),
      );
      if (cameraDeviceIds.length === 1) {
        return {
          status: 'resolved',
          deviceId: cameraDeviceIds[0],
          resolvedBy: 'camera_binding',
        };
      }
      if (cameraDeviceIds.length > 1) {
        return { status: 'ambiguous' };
      }
    }

    if (agentCandidates.length) {
      const agentRows = await this.deviceAgentBindingModel
        .find(
          {
            tenantId: input.tenantId,
            agentId: { $in: agentCandidates },
          },
          { deviceId: 1, _id: 0 },
        )
        .lean()
        .exec();
      const agentDeviceIds = this.uniqueNonEmpty(
        agentRows.map((row) => (typeof row.deviceId === 'string' ? row.deviceId : undefined)),
      );
      if (agentDeviceIds.length === 1) {
        return {
          status: 'resolved',
          deviceId: agentDeviceIds[0],
          resolvedBy: 'agent_binding',
        };
      }
      if (agentDeviceIds.length > 1) {
        return { status: 'ambiguous' };
      }
    }

    return { status: 'none' };
  }

  private async inferMappedDeviceForHeartbeatIngest(input: {
    tenantId: string;
    agentCandidates: string[];
  }): Promise<
    | { status: 'resolved'; deviceId: string; resolvedBy: 'agent_binding' }
    | { status: 'ambiguous' }
    | { status: 'none' }
  > {
    if (!input.agentCandidates.length) {
      return { status: 'none' };
    }

    const agentRows = await this.deviceAgentBindingModel
      .find(
        {
          tenantId: input.tenantId,
          agentId: { $in: input.agentCandidates },
        },
        { deviceId: 1, _id: 0 },
      )
      .lean()
      .exec();
    const agentDeviceIds = this.uniqueNonEmpty(
      agentRows.map((row) => (typeof row.deviceId === 'string' ? row.deviceId : undefined)),
    );
    if (agentDeviceIds.length === 1) {
      return {
        status: 'resolved',
        deviceId: agentDeviceIds[0],
        resolvedBy: 'agent_binding',
      };
    }
    if (agentDeviceIds.length > 1) {
      return { status: 'ambiguous' };
    }
    return { status: 'none' };
  }

  async submitCsr(tenantId: string, body: Record<string, unknown>, actorId = 'system') {
    const deviceId = String(body.deviceId ?? '').trim();
    const csr = String(body.csr ?? '').trim();
    if (!deviceId || !csr) {
      throw new BadRequestException('deviceId and csr are required');
    }

    const device = await this.deviceModel.findOne({ tenantId, deviceId }).lean().exec();
    if (!device) {
      throw new BadRequestException('device not enrolled');
    }

    const active = await this.findActiveCertificate(tenantId, deviceId);
    if (active) {
      throw new BadRequestException('active certificate already exists; use rotate-cert');
    }

    return this.issueCertificate(tenantId, deviceId, csr, actorId, undefined, 'device.csr');
  }

  async issueBootstrapToken(tenantId: string, body: Record<string, unknown>, actorId = 'system') {
    const deviceId = String(body.deviceId ?? '').trim();
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }

    const device = await this.deviceModel.findOne({ tenantId, deviceId }).lean().exec();
    if (!device) {
      throw new BadRequestException('device not enrolled');
    }
    if (device.status?.trim().toLowerCase() !== 'active') {
      throw new BadRequestException('device is not active');
    }
    await this.ensureDeviceRuntimePermissions(tenantId, deviceId);
    const active = await this.findActiveCertificate(tenantId, deviceId);
    if (active) {
      throw new BadRequestException('active certificate already exists; use rotate-cert');
    }
    const mappings = await this.buildMappingsResponse(tenantId, deviceId);
    const mappedCameraRows = Array.isArray(mappings?.data?.cameras) ? mappings.data.cameras : [];
    const mappedAgents = Array.isArray(mappings?.data?.agents) ? mappings.data.agents : [];
    if (!mappedCameraRows.length && !mappedAgents.length) {
      throw new BadRequestException(
        'device has no camera or agent mappings; add a mapped agentId or mapped cameraId+agentId before issuing bootstrap token',
      );
    }
    const missingAgentRows = mappedCameraRows.filter((row) => !row?.agentId || !row.agentId.trim());
    if (missingAgentRows.length) {
      const cameraIds = missingAgentRows
        .map((row) => row?.cameraId?.trim())
        .filter((value): value is string => Boolean(value));
      throw new BadRequestException(`camera mappings missing agentId: ${cameraIds.join(', ')}`);
    }
    const mappedCameras = Array.from(
      new Map(
        mappedCameraRows.map((row) => [
          `${row.cameraId}::${row.agentId}`,
          {
            cameraId: row.cameraId,
            agentId: row.agentId as string,
            siteId: row.siteId,
          },
        ]),
      ).values(),
    );
    await this.runtimeConfigRefresh.requestAclRefreshAndWait('device.bootstrap-token.issue');
    const ttlMinutes = this.normalizeBootstrapTtlMinutes(body.ttlMinutes);
    const rawToken = this.generateBootstrapToken();
    const tokenHash = this.hashBootstrapToken(rawToken);
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);

    await this.bootstrapTokenModel
      .updateMany(
        {
          tenantId,
          deviceId,
          consumedAt: { $exists: false },
          invalidatedAt: { $exists: false },
        },
        { $set: { invalidatedAt: new Date() } },
      )
      .exec();

    await this.bootstrapTokenModel.create({
      tenantId,
      deviceId,
      tokenHash,
      purpose: 'first-cert',
      issuedBy: actorId,
      expiresAt,
    });

    const authorityBundle = await this.deviceCa.getAuthorityBundle(tenantId);
    const mqttServerCa = this.toMqttServerCaResponse(authorityBundle);
    await this.audit.record({
      tenantId,
      actorId,
      action: 'device.bootstrap-token.issue',
      decision: 'allow',
      context: {
        deviceId,
        expiresAt: expiresAt.toISOString(),
        purpose: 'first-cert',
      },
    });

    return {
      data: {
        deviceId,
        bootstrapToken: rawToken,
        expiresAt: expiresAt.toISOString(),
        ttlMinutes,
        purpose: 'first-cert',
        caCertificatePem: authorityBundle.caCertificatePem,
        caCertificateFingerprint: authorityBundle.caCertificateFingerprint,
        caIssuer: authorityBundle.issuer,
        ...mqttServerCa,
        mappedCameras,
        mappedAgents,
      },
    };
  }

  async bootstrapCertificate(body: Record<string, unknown>, actorId = 'bootstrap') {
    const deviceId = String(body.deviceId ?? '').trim();
    const csr = String(body.csr ?? '').trim();
    const bootstrapToken = String(body.bootstrapToken ?? '').trim();
    const sourceIp = typeof body.sourceIp === 'string' ? body.sourceIp.trim() : undefined;
    const userAgent = typeof body.userAgent === 'string' ? body.userAgent.trim() : undefined;

    if (!deviceId || !csr || !bootstrapToken) {
      throw new BadRequestException('deviceId, bootstrapToken, and csr are required');
    }

    const tokenRow = await this.consumeBootstrapToken({
      deviceId,
      bootstrapToken,
      actorId,
      sourceIp,
      userAgent,
    });
    const tenantId = tokenRow.tenantId;
    try {
      const device = await this.deviceModel.findOne({ tenantId, deviceId }).lean().exec();
      if (!device) {
        throw new BadRequestException('device not enrolled');
      }
      if (device.status?.trim().toLowerCase() !== 'active') {
        throw new BadRequestException('device is not active');
      }
      const active = await this.findActiveCertificate(tenantId, deviceId);
      if (active) {
        throw new BadRequestException('active certificate already exists; use rotate-cert');
      }

      const issued = await this.issueCertificate(
        tenantId,
        deviceId,
        csr,
        actorId,
        undefined,
        'device.bootstrap-cert',
      );
      const issuedData =
        issued && typeof issued === 'object' && 'data' in issued
          ? (issued.data as Record<string, unknown>)
          : undefined;

      await this.bootstrapTokenModel
        .updateOne(
          { _id: tokenRow._id },
          {
            $set: {
              issuedSerial: typeof issuedData?.serial === 'string' ? issuedData.serial : undefined,
              csrFingerprint:
                typeof issuedData?.csrFingerprint === 'string'
                  ? issuedData.csrFingerprint
                  : undefined,
            },
          },
        )
        .exec();

      const authorityBundle = await this.deviceCa.getAuthorityBundle(tenantId);
      const mqttServerCa = this.toMqttServerCaResponse(authorityBundle);
      return {
        data: {
          ...(issuedData ?? {}),
          deviceId,
          tenantId,
          caCertificatePem: authorityBundle.caCertificatePem,
          caCertificateFingerprint: authorityBundle.caCertificateFingerprint,
          caIssuer: authorityBundle.issuer,
          ...mqttServerCa,
        },
      };
    } catch (error) {
      this.logger.error(
        `bootstrap certificate issuance failed for tenant=${tenantId} device=${deviceId}`,
        error instanceof Error ? error.stack : String(error),
      );
      await this.restoreBootstrapTokenIfCertificateMissing(tokenRow._id, tenantId, deviceId);
      throw error;
    }
  }

  async rotateCertificate(tenantId: string, body: Record<string, unknown>, actorId = 'system') {
    const deviceId = String(body.deviceId ?? '').trim();
    const csr = String(body.csr ?? '').trim();
    if (!deviceId || !csr) {
      throw new BadRequestException('deviceId and csr are required');
    }

    const active = await this.findActiveCertificate(tenantId, deviceId);
    if (active?.serial) {
      await this.revokeCertificate(tenantId, active.serial, actorId, 'rotated');
    }

    const created = await this.issueCertificate(
      tenantId,
      deviceId,
      csr,
      actorId,
      active?.serial,
      'device.csr',
    );
    await this.audit.record({
      tenantId,
      actorId,
      action: 'device.rotate-cert',
      decision: 'allow',
      context: { deviceId, replacedSerial: active?.serial },
    });
    return created;
  }

  private async issueCertificate(
    tenantId: string,
    deviceId: string,
    csr: string,
    actorId: string,
    replacedSerial?: string,
    auditAction = 'device.csr',
  ) {
    const issued = await this.deviceCa.issueCertificateFromCsr(tenantId, deviceId, csr);
    const cert = (await this.certModel.create({
      tenantId,
      deviceId,
      serial: issued.serial,
      issuer: issued.issuer,
      validFrom: issued.validFrom,
      validTo: issued.validTo,
      fingerprint: issued.fingerprint,
      csrFingerprint: issued.csrFingerprint,
      publicKeyFingerprint: issued.publicKeyFingerprint,
      certificatePem: issued.certificatePem,
      certificateChainPem: issued.certificateChainPem,
    })) as DeviceCertificateEntity;
    await this.deviceModel
      .updateOne(
        { tenantId, deviceId },
        {
          $set: {
            fingerprint: issued.publicKeyFingerprint,
            lastSeen: new Date(),
          },
        },
      )
      .exec();
    await this.audit.record({
      tenantId,
      actorId,
      action: auditAction,
      decision: 'allow',
      context: {
        deviceId,
        serial: issued.serial,
        replacedSerial,
      },
    });
    const authorityBundle = await this.deviceCa.getAuthorityBundle(tenantId);
    return {
      data: {
        ...this.toCertificateResponse(cert, true),
        caCertificatePem: authorityBundle.caCertificatePem,
        caCertificateFingerprint: authorityBundle.caCertificateFingerprint,
        caIssuer: authorityBundle.issuer,
        ...this.toMqttServerCaResponse(authorityBundle),
      },
    };
  }

  private async revokeCertificate(
    tenantId: string,
    serial: string,
    actorId: string,
    reason: string,
    revokedAt = new Date(),
  ) {
    await this.certModel.updateOne({ tenantId, serial }, { $set: { revokedAt } }).exec();
    await this.certRevocationModel
      .findOneAndUpdate(
        { tenantId, serial },
        {
          tenantId,
          serial,
          reason,
          revokedBy: actorId,
          revokedAt,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .exec();
  }

  private async findActiveCertificate(tenantId: string, deviceId: string) {
    return (await this.certModel
      .findOne({ tenantId, deviceId, revokedAt: { $exists: false } })
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as DeviceCertificateEntity | null;
  }

  private async requireActiveDeviceWithCertificate(tenantId: string, deviceId: string) {
    const device = (await this.deviceModel
      .findOne({ tenantId, deviceId })
      .lean()
      .exec()) as DeviceEntity | null;
    if (!device) {
      throw new BadRequestException('device not enrolled');
    }
    if (device.status?.trim().toLowerCase() !== 'active') {
      throw new BadRequestException('device is not active');
    }
    const activeCert = await this.findActiveCertificate(tenantId, deviceId);
    if (!activeCert?.serial) {
      throw new BadRequestException('active certificate not found');
    }
    return device;
  }

  private toCertificateResponse(row: DeviceCertificateEntity, includePem: boolean) {
    return {
      deviceId: row.deviceId,
      serial: row.serial,
      issuer: row.issuer,
      validFrom: row.validFrom,
      validTo: row.validTo,
      fingerprint: row.fingerprint,
      csrFingerprint: row.csrFingerprint,
      publicKeyFingerprint: row.publicKeyFingerprint,
      revokedAt: row.revokedAt,
      ...(includePem
        ? {
            certificatePem: row.certificatePem,
            certificateChainPem: row.certificateChainPem ?? [],
          }
        : {}),
    };
  }

  private toMqttServerCaResponse(authorityBundle: {
    issuer: string;
    caCertificatePem: string;
    caCertificateFingerprint: string;
  }) {
    return {
      mqttServerCaCertificatePem: authorityBundle.caCertificatePem,
      mqttServerCaCertificateFingerprint: authorityBundle.caCertificateFingerprint,
      mqttServerCaIssuer: authorityBundle.issuer,
    };
  }

  private async requireKnownDevice(tenantId: string, deviceId: string) {
    const exists = await this.deviceModel
      .exists({
        tenantId,
        deviceId,
      })
      .exec();
    if (!exists) {
      throw new NotFoundException('device not enrolled');
    }
  }

  private normalizeBootstrapTtlMinutes(value: unknown): number {
    const parsed =
      typeof value === 'number'
        ? value
        : typeof value === 'string'
          ? Number(value)
          : Number(process.env.DEVICE_BOOTSTRAP_TOKEN_TTL_MINUTES ?? '10');
    if (!Number.isFinite(parsed)) return 10;
    return Math.max(1, Math.min(Math.trunc(parsed), 60));
  }

  private generateBootstrapToken(): string {
    return randomBytes(32).toString('base64url');
  }

  private hashBootstrapToken(raw: string): string {
    return createHash('sha256').update(raw, 'utf8').digest('hex');
  }

  private async consumeBootstrapToken(input: {
    deviceId: string;
    bootstrapToken: string;
    actorId: string;
    sourceIp?: string;
    userAgent?: string;
  }) {
    const now = new Date();
    const tokenHash = this.hashBootstrapToken(input.bootstrapToken);
    const row = await this.bootstrapTokenModel
      .findOneAndUpdate(
        {
          deviceId: input.deviceId,
          tokenHash,
          purpose: 'first-cert',
          consumedAt: { $exists: false },
          invalidatedAt: { $exists: false },
          expiresAt: { $gt: now },
        },
        {
          $set: {
            consumedAt: now,
            consumedBy: input.actorId,
            consumedSourceIp: input.sourceIp,
            consumedUserAgent: input.userAgent,
          },
        },
        { new: true },
      )
      .lean()
      .exec();
    if (!row) {
      throw new BadRequestException('bootstrap token is invalid, expired, or already used');
    }
    return row as DeviceBootstrapTokenEntity & { _id: unknown };
  }

  private async restoreBootstrapTokenIfCertificateMissing(
    tokenId: unknown,
    tenantId: string,
    deviceId: string,
  ) {
    try {
      const active = await this.findActiveCertificate(tenantId, deviceId);
      if (active?.serial) {
        return;
      }
      await this.bootstrapTokenModel
        .updateOne(
          { _id: tokenId, issuedSerial: { $exists: false } },
          {
            $unset: {
              consumedAt: '',
              consumedBy: '',
              consumedSourceIp: '',
              consumedUserAgent: '',
            },
          },
        )
        .exec();
    } catch {
      return;
    }
  }

  private async buildMappingsResponse(tenantId: string, deviceId: string) {
    const [agentRows, cameraRows] = await Promise.all([
      this.deviceAgentBindingModel.find({ tenantId, deviceId }).sort({ agentId: 1 }).lean().exec(),
      this.deviceCameraBindingModel
        .find({ tenantId, deviceId })
        .sort({ cameraId: 1 })
        .lean()
        .exec(),
    ]);
    return {
      data: {
        deviceId,
        agents: agentRows.map((row) => row.agentId),
        cameras: cameraRows.map((row) => ({
          cameraId: row.cameraId,
          agentId: row.agentId,
          siteId: row.siteId,
        })),
      },
    };
  }

  private readAgentIds(body: Record<string, unknown>) {
    const values: unknown[] = [];
    if (Array.isArray(body.agentIds)) {
      values.push(...body.agentIds);
    }
    if (Array.isArray(body.agents)) {
      values.push(...body.agents);
    }
    return this.uniqueNonEmpty(
      values.map((value) => (typeof value === 'string' ? value : String(value ?? ''))),
    );
  }

  private readCameraMappings(body: Record<string, unknown>) {
    const items: Array<{
      cameraId: string;
      agentId?: string;
      siteId?: string;
    }> = [];
    const fromArray = Array.isArray(body.cameras) ? body.cameras : [];
    const cameraIds = Array.isArray(body.cameraIds) ? body.cameraIds : [];

    for (const item of fromArray) {
      if (typeof item === 'string') {
        const cameraId = item.trim();
        if (cameraId) {
          items.push({ cameraId });
        }
        continue;
      }
      if (!item || typeof item !== 'object') {
        continue;
      }
      const record = item as Record<string, unknown>;
      const cameraId = typeof record.cameraId === 'string' ? record.cameraId.trim() : '';
      if (!cameraId) {
        continue;
      }
      const agentId =
        typeof record.agentId === 'string' && record.agentId.trim()
          ? record.agentId.trim()
          : undefined;
      const siteId =
        typeof record.siteId === 'string' && record.siteId.trim()
          ? record.siteId.trim()
          : undefined;
      items.push({ cameraId, agentId, siteId });
    }

    for (const item of cameraIds) {
      if (typeof item !== 'string') {
        continue;
      }
      const cameraId = item.trim();
      if (cameraId) {
        items.push({ cameraId });
      }
    }

    const byCamera = new Map<
      string,
      {
        cameraId: string;
        agentId?: string;
        siteId?: string;
      }
    >();
    for (const item of items) {
      byCamera.set(item.cameraId, item);
    }
    return [...byCamera.values()];
  }

  private uniqueNonEmpty(values: Array<string | undefined>): string[] {
    return Array.from(
      new Set(
        values.map((value) => (typeof value === 'string' ? value.trim() : '')).filter(Boolean),
      ),
    );
  }

  private readRtspPublishRequests(body: Record<string, unknown>) {
    const streams = Array.isArray(body.streams) ? body.streams : [];
    const items: DeviceRtspPublishRequest[] = [];
    for (const entry of streams) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const record = entry as Record<string, unknown>;
      const agentId = typeof record.agentId === 'string' ? record.agentId.trim() : '';
      const cameraId = typeof record.cameraId === 'string' ? record.cameraId.trim() : '';
      const variant =
        record.variant === 'sd' ||
        record.variant === 'hd_hevc' ||
        record.variant === 'hd_ai' ||
        record.variant === 'hd_source'
          ? record.variant
          : undefined;
      if (!agentId || !cameraId || !variant) {
        continue;
      }
      items.push({ agentId, cameraId, variant });
    }
    const deduped = new Map<string, DeviceRtspPublishRequest>();
    for (const item of items) {
      deduped.set(`${item.agentId}:${item.cameraId}:${item.variant}`, item);
    }
    return [...deduped.values()];
  }

  private resolveRtspCamera(cameras: CameraEntity[], stream: DeviceRtspPublishRequest) {
    const matches = cameras.filter(
      (camera) =>
        camera.agentId === stream.agentId &&
        (camera.id === stream.cameraId || camera.cameraId === stream.cameraId),
    );
    if (matches.length !== 1) {
      return null;
    }
    return matches[0];
  }

  private toRtspPath(
    tenantId: string,
    agentId: string,
    cameraId: string,
    variant: 'sd' | 'hd_hevc' | 'hd_ai' | 'hd_source',
  ) {
    return `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}`;
  }

  private trustUserPropertyOnly(): boolean {
    return process.env.DEVICE_TRUST_USER_PROPERTY_ONLY === 'true';
  }

  private async ensureDeviceRuntimePermissions(tenantId: string, deviceId: string) {
    const roleId = this.toDeviceRuntimeRoleId(deviceId);
    const roleName = `Device Runtime ${deviceId}`;

    await Promise.all(
      DEVICE_RUNTIME_PERMISSION_KEYS.map((permissionKey) =>
        this.ensurePermissionCatalogEntry(permissionKey),
      ),
    );

    await this.iamRoleModel
      .updateOne(
        { tenantId, id: roleId },
        {
          $setOnInsert: {
            tenantId,
            id: roleId,
            builtIn: true,
          },
          $set: {
            name: roleName,
            description:
              'Auto-managed role for connector certificate operations and RTSP publish ticket requests.',
            status: 'active',
          },
        },
        { upsert: true },
      )
      .exec();

    await Promise.all(
      DEVICE_RUNTIME_PERMISSION_KEYS.map((permissionKey) =>
        this.iamRolePermissionModel
          .updateOne(
            { tenantId, roleId, permissionId: permissionKey },
            {
              $setOnInsert: {
                tenantId,
                roleId,
                permissionId: permissionKey,
              },
            },
            { upsert: true },
          )
          .exec(),
      ),
    );

    const bindingExists = await this.iamPrincipalBindingModel
      .exists({
        tenantId,
        principalType: 'device',
        principalId: deviceId,
        roleId,
        scope: 'global',
      })
      .exec();

    if (!bindingExists) {
      await this.iamPrincipalBindingModel
        .create({
          id: randomUUID(),
          tenantId,
          principalType: 'device',
          principalId: deviceId,
          scope: 'global',
          roleId,
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          if (!/duplicate key/i.test(message)) {
            throw error;
          }
        });
    }
  }

  private async ensurePermissionCatalogEntry(permissionKey: string) {
    const [service, resource, action] = permissionKey
      .split('.')
      .map((part) => part.trim())
      .filter(Boolean);
    if (!service || !resource || !action) {
      return;
    }
    await this.iamPermissionModel
      .updateOne(
        { key: permissionKey },
        {
          $setOnInsert: {
            key: permissionKey,
            service,
            resource,
            action,
            description: `Auto-managed permission for ${permissionKey}`,
          },
        },
        { upsert: true },
      )
      .exec();
  }

  private toDeviceRuntimeRoleId(deviceId: string) {
    const normalized = deviceId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+/, '')
      .replace(/-+$/, '');
    const suffix = normalized || createHash('sha256').update(deviceId).digest('hex').slice(0, 12);
    return `device.runtime.${suffix}`;
  }

  private async assertKnownAgentIds(tenantId: string, agentIds: string[]) {
    if (!agentIds.length) return;
    const rows = (await this.agentModel
      .find({ tenantId, id: { $in: agentIds } }, { id: 1 })
      .lean()
      .exec()) as Array<{ id?: string }>;
    const known = new Set(
      rows.map((row) => (typeof row?.id === 'string' ? row.id.trim() : '')).filter(Boolean),
    );
    const missing = agentIds.filter((agentId) => !known.has(agentId));
    if (missing.length) {
      throw new BadRequestException(`Unknown agentIds for tenant: ${missing.join(', ')}`);
    }
  }

  private async deleteDeviceRecords(tenantId: string, deviceId: string) {
    const session = await this.deviceModel.db.startSession();
    try {
      let value:
        | {
            deletedDevice: boolean;
            deletedCertificates: number;
            deletedBootstrapTokens: number;
            deletedAgentBindings: number;
            deletedCameraBindings: number;
            deletedCertificateRevocations: number;
            deletedIamBindings: number;
            deletedIamRolePermissions: number;
            deletedIamRoles: number;
          }
        | undefined;
      await session.withTransaction(async () => {
        value = await this.executeDeviceDelete(tenantId, deviceId, session);
      });
      return value as NonNullable<typeof value>;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/Transaction numbers are only allowed|replica set|standalone/i.test(message)) {
        return this.executeDeviceDelete(tenantId, deviceId);
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  private async executeDeviceDelete(tenantId: string, deviceId: string, session?: ClientSession) {
    const certificates = (await this.certModel
      .find({ tenantId, deviceId }, { serial: 1, _id: 0 }, { session })
      .lean()
      .exec()) as Array<{ serial?: string }>;
    const serials = certificates
      .map((row) => (typeof row.serial === 'string' ? row.serial.trim() : ''))
      .filter(Boolean);
    const runtimeRoleId = this.toDeviceRuntimeRoleId(deviceId);

    const [
      deletedDevice,
      deletedCertificates,
      deletedBootstrapTokens,
      deletedAgentBindings,
      deletedCameraBindings,
      deletedCertificateRevocations,
      deletedIamBindings,
      deletedIamRolePermissions,
      deletedIamRoles,
    ] = await Promise.all([
      this.deviceModel.deleteOne({ tenantId, deviceId }, { session }).exec(),
      this.certModel.deleteMany({ tenantId, deviceId }, { session }).exec(),
      this.bootstrapTokenModel.deleteMany({ tenantId, deviceId }, { session }).exec(),
      this.deviceAgentBindingModel.deleteMany({ tenantId, deviceId }, { session }).exec(),
      this.deviceCameraBindingModel.deleteMany({ tenantId, deviceId }, { session }).exec(),
      serials.length
        ? this.certRevocationModel
            .deleteMany({ tenantId, serial: { $in: serials } }, { session })
            .exec()
        : Promise.resolve({ deletedCount: 0 }),
      this.iamPrincipalBindingModel
        .deleteMany(
          {
            tenantId,
            $or: [{ principalType: 'device', principalId: deviceId }, { roleId: runtimeRoleId }],
          },
          { session },
        )
        .exec(),
      this.iamRolePermissionModel
        .deleteMany({ tenantId, roleId: runtimeRoleId }, { session })
        .exec(),
      this.iamRoleModel.deleteOne({ tenantId, id: runtimeRoleId }, { session }).exec(),
    ]);

    return {
      deletedDevice: (deletedDevice.deletedCount ?? 0) > 0,
      deletedCertificates: deletedCertificates.deletedCount ?? 0,
      deletedBootstrapTokens: deletedBootstrapTokens.deletedCount ?? 0,
      deletedAgentBindings: deletedAgentBindings.deletedCount ?? 0,
      deletedCameraBindings: deletedCameraBindings.deletedCount ?? 0,
      deletedCertificateRevocations: deletedCertificateRevocations.deletedCount ?? 0,
      deletedIamBindings: deletedIamBindings.deletedCount ?? 0,
      deletedIamRolePermissions: deletedIamRolePermissions.deletedCount ?? 0,
      deletedIamRoles: deletedIamRoles.deletedCount ?? 0,
    };
  }

  private async assertKnownSiteIds(tenantId: string, siteIds: string[]) {
    if (!siteIds.length) return;
    const rows = (await this.siteModel
      .find({ tenantId, id: { $in: siteIds } }, { id: 1 })
      .lean()
      .exec()) as Array<{ id?: string }>;
    const known = new Set(
      rows.map((row) => (typeof row?.id === 'string' ? row.id.trim() : '')).filter(Boolean),
    );
    const missing = siteIds.filter((siteId) => !known.has(siteId));
    if (missing.length) {
      throw new BadRequestException(`Unknown siteIds for tenant: ${missing.join(', ')}`);
    }
  }

  private async assertKnownCameraMappings(
    tenantId: string,
    cameras: Array<{ cameraId: string; agentId?: string; siteId?: string }>,
  ) {
    if (!cameras.length) return;

    const agentIds = this.uniqueNonEmpty(cameras.map((camera) => camera.agentId));
    const siteIds = this.uniqueNonEmpty(cameras.map((camera) => camera.siteId));
    await Promise.all([
      this.assertKnownAgentIds(tenantId, agentIds),
      this.assertKnownSiteIds(tenantId, siteIds),
    ]);

    const agentRows = agentIds.length
      ? ((await this.agentModel
          .find({ tenantId, id: { $in: agentIds } }, { id: 1, siteId: 1 })
          .lean()
          .exec()) as Array<{ id?: string; siteId?: string }>)
      : [];
    const agentSiteById = new Map<string, string>();
    for (const row of agentRows) {
      const agentId = typeof row?.id === 'string' ? row.id.trim() : '';
      const siteId = typeof row?.siteId === 'string' ? row.siteId.trim() : '';
      if (agentId && siteId) {
        agentSiteById.set(agentId, siteId);
      }
    }

    for (const mapping of cameras) {
      if (mapping.agentId && mapping.siteId) {
        const expectedSiteId = agentSiteById.get(mapping.agentId);
        if (expectedSiteId && expectedSiteId !== mapping.siteId) {
          throw new BadRequestException(
            `agentId ${mapping.agentId} does not belong to siteId ${mapping.siteId}`,
          );
        }
      }

      const filter: Record<string, unknown> = {
        tenantId,
        $or: [{ id: mapping.cameraId }, { cameraId: mapping.cameraId }],
      };
      if (mapping.agentId) {
        filter.agentId = mapping.agentId;
      }
      if (mapping.siteId) {
        filter.siteId = mapping.siteId;
      }

      const candidates = (await this.cameraModel
        .find(filter, { id: 1, cameraId: 1, agentId: 1, siteId: 1 })
        .limit(2)
        .lean()
        .exec()) as Array<{
        id?: string;
        cameraId?: string;
        agentId?: string;
        siteId?: string;
      }>;

      if (!candidates.length) {
        throw new BadRequestException(
          `cameraId ${mapping.cameraId} is not registered for this tenant`,
        );
      }
      if (!mapping.agentId && candidates.length > 1) {
        throw new BadRequestException(`cameraId ${mapping.cameraId} is ambiguous; provide agentId`);
      }
    }
  }

  private async assertNoCameraOwnershipConflicts(
    tenantId: string,
    deviceId: string,
    cameras: Array<{ cameraId: string; agentId?: string; siteId?: string }>,
  ) {
    const cameraIds = this.uniqueNonEmpty(cameras.map((camera) => camera.cameraId));
    if (!cameraIds.length) return;

    const existingBindings = (await this.deviceCameraBindingModel
      .find({
        tenantId,
        deviceId: { $ne: deviceId },
        cameraId: { $in: cameraIds },
      })
      .sort({ cameraId: 1, deviceId: 1 })
      .lean()
      .exec()) as Array<{
      deviceId?: string;
      cameraId?: string;
      agentId?: string;
      siteId?: string;
    }>;

    const conflict = existingBindings.find((binding) => {
      const cameraId = typeof binding.cameraId === 'string' ? binding.cameraId.trim() : '';
      return Boolean(cameraId);
    });
    if (!conflict) return;

    const conflictCameraId =
      typeof conflict.cameraId === 'string' ? conflict.cameraId.trim() : 'unknown-camera';
    const conflictDeviceId =
      typeof conflict.deviceId === 'string' ? conflict.deviceId.trim() : 'unknown-device';
    const details = [
      typeof conflict.agentId === 'string' && conflict.agentId.trim()
        ? `agentId=${conflict.agentId.trim()}`
        : '',
      typeof conflict.siteId === 'string' && conflict.siteId.trim()
        ? `siteId=${conflict.siteId.trim()}`
        : '',
    ].filter(Boolean);
    const suffix = details.length ? ` (${details.join(', ')})` : '';

    throw new BadRequestException(
      `camera ownership conflict: ${conflictCameraId} -> ${conflictDeviceId}${suffix}. Remove the existing mapping before assigning this camera to ${deviceId}.`,
    );
  }
}
