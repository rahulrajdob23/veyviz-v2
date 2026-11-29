import { Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import type { Model } from 'mongoose';
import { firstValueFrom, timeout } from 'rxjs';
import { MeasurementConfigProjectionOutboxEntity } from '../models/drawing-revisions.model';
import { resolvePolicyAuditTlsOptions } from './policy-audit.service';
import { DrawingRuntimeCommissioningV2Schema, MeasurementConfigProjectionV2Schema } from '@veyviz/shared/dist/domain/measurement-v2';

import {MEASUREMENT_CURRENT_OUTPUT_COMMAND,MeasurementCurrentOutputRequestSchema,MeasurementCurrentOutputResultSchema} from '@veyviz/contracts/dist/measurement-current-output-v1';
import {CameraMeasurementWorkSnapshotSchema} from '@veyviz/contracts/dist/ai-measurement-work-v1';

export function resolveMeasurementAnalyticsTlsOptions(
  env: NodeJS.ProcessEnv = process.env,
  host = 'analytics-service',
) {
  const setting = env.ANALYTICS_SERVICE_TLS_ENABLED;
  if (setting === undefined) return resolvePolicyAuditTlsOptions(env, host);
  const enabled = setting.trim().toLowerCase();
  if (!['true', 'false'].includes(enabled))
    throw new Error('ANALYTICS_SERVICE_TLS_ENABLED must be true or false');
  return resolvePolicyAuditTlsOptions({ ...env, INTERNAL_SERVICE_TLS_ENABLED: enabled }, host);
}

/** The persisted outbox is the retry authority. A transport response never means
 * that an external worker applied this configuration. */
@Injectable()
export class MeasurementConfigDeliveryService implements OnApplicationBootstrap, OnModuleDestroy {
  private client?: ClientProxy;
  private timer?: ReturnType<typeof setInterval>;
  private draining = false;
  constructor(
    @InjectModel(MeasurementConfigProjectionOutboxEntity.name)
    private readonly model: Model<MeasurementConfigProjectionOutboxEntity>,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      void this.drain().catch(() => undefined);
    }, 5000);
    this.timer.unref();
    void this.drain().catch(() => undefined);
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.client?.close();
  }

  async drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      const rows = await this.model
        .find({
          deliveredAt: { $exists: false },
          $or: [{ nextAttemptAt: { $exists: false } }, { nextAttemptAt: { $lte: new Date() } }],
        })
        .sort({ projectionSeq: 1 })
        .limit(20)
        .lean<MeasurementConfigProjectionOutboxEntity[]>()
        .exec();
      for (const row of rows) {
        const identity = {
          tenantId: row.tenantId,
          projectionSeq: row.projectionSeq,
          deliveredAt: { $exists: false },
        };
        try {
          const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
          const internalToken = tokenFile
            ? readFileSync(tokenFile, 'utf8').trim()
            : process.env.INTERNAL_SERVICE_TOKEN?.trim();
          if (!internalToken) throw new Error('INTERNAL_SERVICE_TOKEN_REQUIRED');
          const response = await firstValueFrom(
            this.getClient()
              .send<{
                data?: {
                  status?: string;
                  registryId?: string;
                  calibrationVersion?: number;
                  projectionSeq?: number;
                };
              }>(
                { cmd: 'analytics.measurement-config.project' },
                { tenantId: row.tenantId, projection: row.projection, internalToken },
              )
              .pipe(timeout(2000)),
          );
          const ack = response?.data;
          if (
            !ack ||
            !['accepted', 'duplicate'].includes(ack.status ?? '') ||
            ack.registryId !== row.registryId ||
            ack.calibrationVersion !== row.calibrationVersion ||
            ack.projectionSeq !== row.projectionSeq
          )
            throw new Error('PROJECTION_ACK_NOT_EXACT');
          await this.model
            .updateOne(identity, {
              $set: { deliveredAt: new Date(), deliveryStatus: ack.status },
              $unset: { nextAttemptAt: 1 },
              $inc: { deliveryAttempts: 1 },
            })
            .exec();
        } catch {
          // Do not persist transport errors: they can include endpoints or credentials.
          await this.model
            .updateOne(identity, {
              $set: {
                nextAttemptAt: new Date(Date.now() + 30000),
                deliveryStatus: 'retry_pending',
              },
              $inc: { deliveryAttempts: 1 },
            })
            .exec();
        }
      }
    } finally {
      this.draining = false;
    }
  }

  async readCapabilities(tenantId: string, registryId?: string) {
    try {
      const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
      const internalToken = tokenFile
        ? readFileSync(tokenFile, 'utf8').trim()
        : process.env.INTERNAL_SERVICE_TOKEN?.trim();
      if (!internalToken) return null;
      const response = await firstValueFrom(
        this.getClient()
          .send<{
            data?: unknown;
          }>({ cmd: 'analytics.measurement-capabilities.read' }, { tenantId, internalToken, ...(registryId ? { registryId } : {}) })
          .pipe(timeout(2000)),
      );
      const parsed = DrawingRuntimeCommissioningV2Schema.safeParse(response?.data);
      if (!parsed.success || parsed.data.tenantId !== tenantId ||
          (parsed.data.exactCrossingScope && parsed.data.exactCrossingScope.registryId !== registryId)) return null;
      return parsed.data;
    } catch {
      return null;
    }
  }

  async readIssuedProjection(tenantId:string,registryId:string,calibrationVersion:number,projectionSeq:number){
    const row=await this.model.findOne({tenantId,registryId,calibrationVersion,projectionSeq}).lean<MeasurementConfigProjectionOutboxEntity | null>().exec();
    const parsed=MeasurementConfigProjectionV2Schema.safeParse(row?.projection);
    if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.registryId!==registryId||parsed.data.calibrationVersion!==calibrationVersion||parsed.data.projectionSeq!==projectionSeq)throw new Error('MEASUREMENT_ISSUED_PROJECTION_UNAVAILABLE');
    return parsed.data;
  }

  async readCurrentOutput(input:unknown,projection:unknown) {
    const snapshot=CameraMeasurementWorkSnapshotSchema.parse(input);
    const tokenFile=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken=tokenFile?readFileSync(tokenFile,'utf8').trim():process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if(!internalToken)throw new Error('INTERNAL_SERVICE_TOKEN_REQUIRED');
    const request=MeasurementCurrentOutputRequestSchema.parse({version:1,snapshot,projection,internalToken});
    const parsed=MeasurementCurrentOutputResultSchema.parse(await firstValueFrom(this.getClient().send({cmd:MEASUREMENT_CURRENT_OUTPUT_COMMAND},request).pipe(timeout(5000))));
    const data=parsed.data,expected=snapshot.data;
    if(data.tenantId!==expected.tenantId||data.registryId!==expected.registryId||data.calibrationVersion!==expected.calibrationVersion||data.projectionSeq!==expected.projectionSeq||
      JSON.stringify(data.bindings.map(row=>row.measurementBindingId).sort())!==JSON.stringify(expected.measurementBindingIds))throw new Error('MEASUREMENT_CURRENT_OUTPUT_SCOPE_MISMATCH');
    return parsed;
  }

  private getClient() {
    const host =
      process.env.ANALYTICS_SERVICE_HOST?.trim() ||
      process.env.ANALYTICS_HOST?.trim() ||
      'analytics-service';
    this.client ??= ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host,
        port: Number(process.env.ANALYTICS_SERVICE_PORT || process.env.ANALYTICS_PORT || 7001),
        tlsOptions: resolveMeasurementAnalyticsTlsOptions(process.env, host),
      },
    });
    return this.client;
  }
}
