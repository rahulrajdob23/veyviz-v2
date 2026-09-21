import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Offline, deterministic dry run. It never connects to a database or changes source records. */
export function planMeasurementSourceReview(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.calibrations) || !Array.isArray(snapshot.manualConfigurations)) throw new Error('Expected calibrations and manualConfigurations exports');
  const geometries = snapshot.calibrations.flatMap(calibration => [
    ...(calibration.entranceLines ?? []).map(geometry => ({ calibration, geometry, kind: 'line' })),
    ...(calibration.perimeterPolygons ?? []).map(geometry => ({ calibration, geometry, kind: 'area' })),
  ]);
  const classifications = geometries.map(({ calibration, geometry, kind }) => ({
    tenantId: calibration.tenantId, registryId: calibration.registryId,
    calibrationVersion: calibration.calibrationVersion ?? null, geometryId: geometry.id,
    action: geometry.measurementTarget ? 'retain' : 'review',
    reasons: geometry.measurementTarget ? [] : [kind === 'line' && geometry.isMallEntry ? 'legacy_mall_flag_may_be_mapper_default' : 'measured_place_not_reviewed'],
  }));
  const associations = snapshot.manualConfigurations.flatMap(configuration => [
    ...(configuration.directAreas ?? []).map(area => ({ ...area, kind: 'area', sourceId: area.areaId })),
    ...(configuration.boundarySets ?? []).flatMap(set => set.assignments.map(assignment => ({ ...assignment, kind: 'line', sourceId: assignment.boundaryId }))),
  ].map(source => {
    const matches = geometries.filter(({ calibration, geometry, kind }) => calibration.tenantId === configuration.tenantId && calibration.siteId === configuration.siteId && calibration.registryId === source.cameraId && kind === source.kind && geometry.id === source.sourceId);
    return { tenantId: configuration.tenantId, siteId: configuration.siteId, cameraId: source.cameraId, sourceId: source.sourceId,
      action: matches.length ? 'retain_identity' : 'review',
      reason: matches.length ? 'exact_camera_geometry_match' : 'no_exact_owned_geometry_match',
      // Historical manual balances/checkboxes never become live commissioning evidence.
      activate: false,
    };
  }));
  return { format: 'measurement-source-review.v1', dryRun: true, classifications, associations };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = process.argv[process.argv.indexOf('--input') + 1];
  if (!process.argv.includes('--input') || !input) throw new Error('Usage: node tools/migrations/measurement-source-review.mjs --input exported-snapshot.json [--output review.json]');
  const report = JSON.stringify(planMeasurementSourceReview(JSON.parse(readFileSync(input, 'utf8'))), null, 2) + '\n';
  const output = process.argv.includes('--output') ? process.argv[process.argv.indexOf('--output') + 1] : undefined;
  if (output) writeFileSync(output, report); else process.stdout.write(report);
}
