import {
  expandPermissionAliases,
  hasDirectPermission,
} from './permission-aliases';

describe('permission aliases', () => {
  const originalAliasSetting = process.env.IAM_ENABLE_PERMISSION_ALIASES;

  afterEach(() => {
    process.env.IAM_ENABLE_PERMISSION_ALIASES = originalAliasSetting;
  });

  it('expands legacy keys to canonical permission IDs', () => {
    process.env.IAM_ENABLE_PERMISSION_ALIASES = 'true';
    const expanded = expandPermissionAliases(['analytics.view']);
    expect(expanded.has('analytics.kpis.read')).toBe(true);
    expect(expanded.has('analytics.perimeters.read')).toBe(true);
    expect(expanded.has('analytics.lnpr.read')).toBe(true);
  });

  it('expands canonical IDs to legacy aliases in compatibility mode', () => {
    process.env.IAM_ENABLE_PERMISSION_ALIASES = 'true';
    const expanded = expandPermissionAliases(['report.jobs.execute']);
    expect(expanded.has('report.run')).toBe(true);
  });

  it('maps service-client ingest aliases to the new canonical permissions', () => {
    process.env.IAM_ENABLE_PERMISSION_ALIASES = 'true';
    const expanded = expandPermissionAliases([
      'media.alert_ingest.ingest',
      'service_identity.configure',
    ]);
    expect(expanded.has('alerts.ingest.write')).toBe(true);
    expect(expanded.has('topology.service_identity.configure')).toBe(true);
  });

  it('keeps legacy LNPR recording roles compatible with protected recording media', () => {
    process.env.IAM_ENABLE_PERMISSION_ALIASES = 'true';
    const expanded = expandPermissionAliases(['lpr.recordings.read']);
    expect(expanded.has('recording.files.read')).toBe(true);
  });

  it('maps legacy watchlist subscriber permissions to the new alerting permission', () => {
    process.env.IAM_ENABLE_PERMISSION_ALIASES = 'true';
    const expanded = expandPermissionAliases([
      'watchlist.subscribers.configure',
      'watchlist.manage',
    ]);
    expect(expanded.has('watchlist.alerting.configure')).toBe(true);
  });

  it('maps Operations Ledger compatibility permissions to canonical IDs', () => {
    process.env.IAM_ENABLE_PERMISSION_ALIASES = 'true';
    const expanded = expandPermissionAliases(['operations.manage']);

    expect(expanded.has('operations.ledger.read')).toBe(true);
    expect(expanded.has('operations.events.review')).toBe(true);
    expect(expanded.has('operations.rules.publish')).toBe(true);
    expect(expanded.has('operations.camera_capability.write')).toBe(true);
    expect(expanded.has('operations.reports.run')).toBe(true);
  });

  it('does not expand aliases when compatibility mode is disabled', () => {
    process.env.IAM_ENABLE_PERMISSION_ALIASES = 'false';
    const expanded = expandPermissionAliases(['analytics.view']);
    expect(expanded.has('analytics.view')).toBe(true);
    expect(expanded.has('analytics.kpis.read')).toBe(false);
  });

  it('checks direct permission membership without alias expansion', () => {
    expect(hasDirectPermission(['analytics.view'], 'analytics.view')).toBe(
      true,
    );
    expect(hasDirectPermission(['analytics.view'], 'analytics.kpis.read')).toBe(
      false,
    );
  });
});
