import { deriveMeasurementSources } from './derived-measurement-configuration.service';
import type { CameraEntity } from '../models/camera.model';
import type { CameraCalibrationEntity } from '../models/camera-calibration.model';
import type { CameraCalibrationReadinessEntity } from '../models/camera-calibration-readiness.model';

function fixture(count: number) {
  const cameras = Array.from({ length: count }, (_, index) => ({ id: `camera-${index}`, cameraId: `source-${index}`, agentId: 'floor', siteId: 'site', tenantId: 'tenant' } as CameraEntity));
  const records = cameras.map(camera => ({ ...camera, id: `${camera.id}:v3`, registryId: camera.id, status: 'published', calibrationVersion: 3, frame: { streamVariant: 'hd_ai' },
    entranceLines: [{ id: 'door', enabled: true, isMallEntry: true, enterFrom: 'left', measurementTarget: { floorId: 'floor' }, rule: { ruleId: 'crossing', intent: 'entry_line', objectClass: 'person' } }],
    perimeterPolygons: Array.from({ length: 3 }, (_, i) => ({ id: `area-${i}`, name: `Area ${i}`, enabled: true, rule: { ruleId: `rule-${i}`, intent: 'count_zone', objectClass: 'person' } })),
  } as unknown as CameraCalibrationEntity));
  const receipts = records.map(record => ({ ...record, status: 'ready', ruleReadiness: [
    ...record.perimeterPolygons.map(polygon => ({ geometryId: polygon.id, ruleId: polygon.rule!.ruleId, status: 'ready', supportedMetricKinds: ['count'] })),
    { geometryId: 'door', ruleId: 'crossing', status: 'ready', supportedMetricKinds: ['line_crossing'] },
  ] } as unknown as CameraCalibrationReadinessEntity));
  receipts.forEach(receipt => { receipt.streamVariant = 'hd_ai'; receipt.appliedAt = new Date('2026-01-01T00:00:00Z'); receipt.processorGeneration = 'generation-1'; });
  return { cameras, records, receipts };
}

describe('applied measurement source projection', () => {
  it.each([1, 2, 7])('derives %i cameras and multiple drawings without manual site records', count => {
    const f = fixture(count);
    const result = deriveMeasurementSources(f.cameras, f.records, f.receipts);
    expect(result.areas).toHaveLength(count * 3);
    expect(result.areas[0]).toEqual({ cameraId: 'camera-0', areaId: 'area-0', label: 'Area 0', calibrationVersion: 3, calibrationId: 'area-0', objectClass: 'person', effectiveFrom: '2026-01-01T00:00:00.000Z' });
    expect(result.boundarySets[0].assignments).toHaveLength(count);
  });
  it('does not infer readiness from publication or accept wrong version, tenant or camera assignment', () => {
    for (const patch of [{ status: 'blocked' }, { calibrationVersion: 2 }, { tenantId: 'other' }, { siteId: 'other' }, { streamVariant: 'sd' }]) {
      const f = fixture(1);
      Object.assign(f.receipts[0], patch);
      expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).areas).toEqual([]);
    }
    const f = fixture(1);
    f.cameras[0].siteId = 'new-site';
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).areas).toEqual([]);
    f.records[0].status = 'draft';
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).areas).toEqual([]);
  });
  it('keeps direct counts independent of exterior boundaries and excludes queue/disabled/unsupported geometries', () => {
    const f = fixture(1);
    f.records[0].entranceLines = [];
    f.records[0].perimeterPolygons[0].enabled = false;
    f.records[0].perimeterPolygons[1].rule!.intent = 'queue_zone';
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts)).toMatchObject({ areas: [{ areaId: 'area-2' }], boundarySets: [] });
    f.receipts[0].ruleReadiness = [];
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).areas).toEqual([]);
  });
  it('requires review of ambiguous legacy site flags and never uses doorway names to classify people', () => {
    const f = fixture(1);
    f.records[0].entranceLines[0].name = 'Staff entrance';
    delete f.records[0].entranceLines[0].measurementTarget;
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).boundarySets).toEqual([]);
    f.records[0].entranceLines[0].measurementTarget = { floorId: 'floor' };
    f.records[0].entranceLines[0].isMallEntry = false;
    expect(deriveMeasurementSources(f.cameras, f.records, f.receipts).boundarySets).toEqual([]);
  });
});
