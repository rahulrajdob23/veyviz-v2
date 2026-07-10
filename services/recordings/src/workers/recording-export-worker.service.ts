import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { hostname, tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { RecordingsService } from '../services/recordings.service';
import { StorageService } from '../services/storage.service';
import { createInternalTcpClient } from '../common/internal-tcp-client';

type MobileExportJob = {
  tenantId: string;
  principalSub: string;
  jobId: string;
  recordingId: string;
  cameraId?: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'expired';
  format: 'mp4';
  includeWatermark: boolean;
  attemptCount?: number;
  maxAttempts?: number;
};

type TopologyResponse<T> = {
  data?: T | null;
};

@Injectable()
export class RecordingExportWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RecordingExportWorkerService.name);
  private readonly topologyClient: ClientProxy;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly recordings: RecordingsService,
    private readonly storage: StorageService,
  ) {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
      defaultPort: 7001,
      tlsServername: 'topology-service',
      tlsEnabledEnvKeys: ['TOPOLOGY_SERVICE_TLS_ENABLED', 'TOPOLOGY_TLS_ENABLED'],
    });
  }

  onModuleInit() {
    if (!isEnabled(process.env.MOBILE_RECORDING_EXPORT_WORKER_ENABLED)) {
      return;
    }
    const intervalMs = readPositiveInteger(
      process.env.MOBILE_RECORDING_EXPORT_WORKER_POLL_MS,
      5000,
      1000,
      60000,
    );
    this.timer = setInterval(() => {
      void this.processNextJob().catch((error) => {
        this.logger.warn(`Mobile recording export worker poll failed: ${safeError(error)}`);
      });
    }, intervalMs);
    this.timer.unref?.();
    void this.processNextJob().catch((error) => {
      this.logger.warn(`Mobile recording export worker startup poll failed: ${safeError(error)}`);
    });
  }

  async onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    await this.topologyClient.close();
  }

  async processNextJob() {
    if (this.running) {
      return false;
    }
    this.running = true;
    try {
      const claim = await this.sendTopology<TopologyResponse<MobileExportJob>>(
        'mobile.recording-export.claim',
        {
          body: {
            workerId: workerId(),
            leaseSeconds: readPositiveInteger(
              process.env.MOBILE_RECORDING_EXPORT_WORKER_LEASE_SECONDS,
              300,
              30,
              3600,
            ),
          },
        },
      );
      const job = claim?.data;
      if (!job) {
        return false;
      }
      await this.processJob(job);
      return true;
    } finally {
      this.running = false;
    }
  }

  private async processJob(job: MobileExportJob) {
    const destinationBucket = process.env.MOBILE_RECORDING_EXPORT_BUCKET?.trim();
    if (!destinationBucket) {
      await this.failJob(job, 'export_bucket_not_configured', false);
      return;
    }
    if (!isBucketAllowed(destinationBucket)) {
      await this.failJob(job, 'export_bucket_not_allowed', false);
      return;
    }
    if (job.includeWatermark && !isEnabled(process.env.MOBILE_RECORDING_EXPORT_WATERMARK_ENABLED)) {
      await this.failJob(job, 'watermark_backend_pending', false);
      return;
    }
    if (!this.storage.isEnabled()) {
      await this.failJob(job, 'storage_not_configured', true);
      return;
    }

    try {
      const metadata = await this.recordings.getMediaMetadata(
        job.recordingId,
        job.tenantId,
        job.cameraId ? [job.cameraId] : undefined,
      );
      const destinationObjectKey = exportObjectKey(job.tenantId, job.recordingId, job.jobId);
      if (job.includeWatermark) {
        await this.createWatermarkedExport(
          metadata.bucket,
          metadata.objectKey,
          destinationBucket,
          destinationObjectKey,
        );
      } else {
        await this.storage.copyObject(
          metadata.bucket,
          metadata.objectKey,
          destinationBucket,
          destinationObjectKey,
        );
      }
      await this.completeJob(job, `gs://${destinationBucket}/${destinationObjectKey}`);
    } catch (error) {
      await this.failJob(job, `export_processing_failed:${safeError(error)}`, true);
    }
  }

  private async createWatermarkedExport(
    sourceBucket: string,
    sourceObjectKey: string,
    destinationBucket: string,
    destinationObjectKey: string,
  ) {
    const workDir = await mkdtemp(join(tmpdir(), 'veyviz-mobile-export-'));
    const inputPath = join(workDir, 'source.mp4');
    const outputPath = join(workDir, 'export.mp4');
    try {
      await this.storage.downloadObjectToFile(sourceBucket, sourceObjectKey, inputPath);
      await runFfmpegWatermark(inputPath, outputPath);
      await this.storage.uploadFile(destinationBucket, destinationObjectKey, outputPath, 'video/mp4');
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  private async completeJob(job: MobileExportJob, exportObjectRef: string) {
    await this.sendTopology('mobile.recording-export.complete', {
      id: job.jobId,
      body: {
        tenantId: job.tenantId,
        recordingId: job.recordingId,
        workerId: workerId(),
        exportObjectRef,
      },
    });
    this.logger.log(
      `Completed mobile recording export job ${job.jobId} for recording ${job.recordingId}`,
    );
  }

  private async failJob(job: MobileExportJob, reason: string, retryable: boolean) {
    await this.sendTopology('mobile.recording-export.fail', {
      id: job.jobId,
      body: {
        tenantId: job.tenantId,
        recordingId: job.recordingId,
        workerId: workerId(),
        reason,
        retryable,
        retryAfterSeconds: readPositiveInteger(
          process.env.MOBILE_RECORDING_EXPORT_WORKER_RETRY_AFTER_SECONDS,
          60,
          10,
          3600,
        ),
      },
    });
    this.logger.warn(
      `Marked mobile recording export job ${job.jobId} as ${retryable ? 'retryable' : 'failed'}`,
    );
  }

  private async sendTopology<T = unknown>(command: string, payload: Record<string, unknown>) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new Error('INTERNAL_SERVICE_TOKEN is required for recording export worker calls');
    }
    return firstValueFrom(
      this.topologyClient.send({ cmd: command }, { ...payload, internalToken }),
    ) as Promise<T>;
  }
}

function isEnabled(value: string | undefined) {
  return value?.trim().toLowerCase() === 'true';
}

function workerId() {
  return (
    process.env.MOBILE_RECORDING_EXPORT_WORKER_ID?.trim() ||
    `recordings-service-${hostname()}-${process.pid}`
  );
}

function readPositiveInteger(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
) {
  const parsed = Number(value?.trim() ?? '');
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(minimum, Math.min(maximum, Math.floor(parsed)));
}

function isBucketAllowed(bucket: string) {
  const allowed = (process.env.MOBILE_RECORDING_EXPORT_ALLOWED_BUCKETS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return allowed.includes(bucket);
}

function exportObjectKey(tenantId: string, recordingId: string, jobId: string) {
  const safeRecordingId = safePathSegment(recordingId);
  const safeJobId = safePathSegment(jobId);
  return `tenants/${tenantId}/recording-exports/${safeRecordingId}/${safeJobId}.mp4`;
}

function safePathSegment(value: string) {
  return value.trim().replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 160) || 'export';
}

function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/gs:\/\/[^\s]+/gi, '[redacted-storage-ref]')
    .replace(/https?:\/\/[^\s]+/gi, '[redacted-url]')
    .replace(/tenants\/[^\s]+/gi, 'tenants/[redacted]');
}

function runFfmpegWatermark(inputPath: string, outputPath: string) {
  const ffmpegPath = process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
  const watermarkText =
    process.env.MOBILE_RECORDING_EXPORT_WATERMARK_TEXT?.trim() || 'Veyviz Mobile Export';
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    inputPath,
    '-vf',
    `drawtext=text='${escapeDrawtext(watermarkText)}':x=24:y=h-th-24:fontcolor=white:fontsize=24:box=1:boxcolor=black@0.45:boxborderw=8`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-movflags',
    '+faststart',
    '-c:a',
    'copy',
    outputPath,
  ];
  return new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk).slice(0, 1000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`ffmpeg exited ${code}: ${safeError(stderr)}`));
    });
  });
}

function escapeDrawtext(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}
