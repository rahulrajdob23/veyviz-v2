import { Body, Controller, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ReportCameraStatusRequestSchema, ReportCameraStatusResponseSchema, REPORT_CAMERA_STATUS_PATH } from '@veyviz/contracts/dist/report-camera-status';
import { z } from 'zod';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { CamerasService } from '../cameras/cameras.service';
import { LiveService } from '../live/live.service';
import { LiveControlClient } from '../live/live-control.client';

const reference = z.object({
  id: ReportCameraStatusRequestSchema.shape.siteId,
  agentId: ReportCameraStatusRequestSchema.shape.siteId,
  cameraId: ReportCameraStatusRequestSchema.shape.siteId,
  site: ReportCameraStatusRequestSchema.shape.siteId, permitted: z.boolean().optional(),
});
const registrySchema = z.object({ tenantId: z.string(), items: z.array(reference).max(1000) });
const statuses = z.enum(['online', 'offline', 'error', 'unknown']);
const observations = z.array(z.object({ id: ReportCameraStatusRequestSchema.shape.siteId, status: statuses })).max(1000);

@Controller(REPORT_CAMERA_STATUS_PATH)
export class ReportCameraHealthInternalController {
  constructor(private readonly cameras: CamerasService, private readonly live: LiveService,
    private readonly control: LiveControlClient) {}

  @Post()
  @UseGuards(InternalServiceGuard)
  async read(@Body(new ZodValidationPipe(ReportCameraStatusRequestSchema)) body: z.infer<typeof ReportCameraStatusRequestSchema>) {
    const registry = registrySchema.parse(await this.cameras.registry(body.tenantId));
    if (registry.tenantId !== body.tenantId) throw new ServiceUnavailableException('Camera registry tenant mismatch');
    const references = registry.items.filter(row => row.permitted !== false && (body.siteId === 'all' || row.site === body.siteId));
    if (new Set(references.map(row => row.id)).size !== references.length) throw new ServiceUnavailableException('Duplicate camera registry IDs');
    const observed = await this.live.listAuthorizedCameras(body.tenantId, undefined, undefined,
      body.siteId === 'all' ? undefined : { siteId: body.siteId });
    const rows = observations.parse(observed);
    if (new Set(rows.map(row => row.id)).size !== rows.length) throw new ServiceUnavailableException('Duplicate camera status IDs');
    const byId = new Map(rows.map(row => [row.id, row]));
    // Resolve paths from the current owner registry; caller input never supplies inventory or paths.
    const inventory = references.map(row => ({ id: row.id, agentId: row.agentId, cameraId: row.cameraId,
      status: statuses.parse(byId.get(row.id)?.status ?? 'unknown') }));
    const projected = await this.control.project({ tenantId: body.tenantId, ownerSubject: 'reports-service', principalType: 'client' }, inventory);
    const ids = new Set(inventory.map(row => row.id));
    if (projected.length !== inventory.length || projected.some(row => !ids.has(String(row.id)) || row.readinessStatus === 'unavailable')) {
      throw new ServiceUnavailableException('Current live readiness unavailable');
    }
    return ReportCameraStatusResponseSchema.parse({ ...body, capturedAt: new Date().toISOString(),
      cameras: projected.map(row => ({ id: row.id, status: row.status })) });
  }
}
