type MeasurementV2 = {
  contractVersion: 2;
  metric:
    | 'mall_occupancy_estimate'
    | 'area_people_count'
    | 'entry_crossings'
    | 'exit_crossings'
    | 'dwell_duration'
    | 'queue_depth'
    | 'availability_percent';
  value: number;
  unit: 'people' | 'crossings' | 'seconds' | 'percent';
  calculation: 'direct_reading' | 'entry_exit_balance' | 'sum_of_non_overlapping_areas';
  scope: {
    kind: 'mall' | 'site' | 'floor' | 'named_area' | 'boundary';
    id: string;
    label: string;
  };
  observedAt: string;       // ISO timestamp
  businessDate?: string;    // e.g. 2026-09-04, in timezone below
  timezone: string;         // IANA value, e.g. Asia/Kolkata
  quality: {
    state: 'good' | 'stale' | 'incomplete' | 'unknown';
    inputCoverage?: number; // 0–100, only when it can be measured
    reason?: string;
  };
  source: {
    perimeterOrBoundaryIds: string[];
    methodVersion: string;
  };
};
