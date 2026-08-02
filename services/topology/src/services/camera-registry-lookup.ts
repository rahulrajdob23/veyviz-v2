import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ClientSession, Model } from 'mongoose';
import { CameraEntity } from '../models/camera.model';

/**
 * Finds the camera a calibration request is talking about.
 *
 * Callers hand us a "registry id", but the field it lands in depends on how the
 * camera was created: the hub's own id, or the id the connector reported. Both
 * are accepted, in that order, and always inside the tenant.
 *
 * The three calibration services each had their own copy of this. They must
 * agree — a camera that one of them can find and another cannot is a screen
 * that says a camera is not calibrated when it is.
 */
export async function resolveCameraByRegistryId(
  cameraModel: Model<CameraEntity>,
  tenantId: string,
  registryId: string,
  session?: ClientSession | null,
): Promise<CameraEntity> {
  const normalized = registryId?.trim();
  if (!normalized) {
    throw new BadRequestException('registryId is required');
  }

  for (const filter of [
    { tenantId, id: normalized },
    { tenantId, cameraId: normalized },
  ]) {
    const query = cameraModel.findOne(filter);
    const found = (await (session ? query.session(session) : query)
      .lean()
      .exec()) as CameraEntity | null;
    if (found) return found;
  }

  throw new NotFoundException('camera not found');
}
