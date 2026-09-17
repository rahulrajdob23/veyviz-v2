import { readFileSync } from 'node:fs';
import path from 'node:path';

describe('enterprise report reference template', () => {
  const template = readFileSync(
    path.resolve(__dirname, '../templates/veyviz_enterprise_report_template.html'),
    'utf8',
  );

  it('uses the repaired people-count meanings in every customer-facing label', () => {
    expect(template).toContain('People Here Now');
    expect(template).toContain('Latest Movement');
    expect(template).toContain('Reporting-day Totals');
    expect(template).toContain('Mall People Estimate');
    expect(template).toContain('{{kpis.mallPeopleEstimate}}');
    expect(template).toContain('preserve a measured zero as 0');
    expect(template).toContain('missing or invalid owner data as unavailable, never as zero');
    expect(template).not.toMatch(/Current Occupancy|Avg True Occupancy/);
    expect(template).not.toContain('{{kpis.totalOccupancy}}');
  });

  it('marks every pre-cutover crossing presentation as sampled and not auditable', () => {
    expect(template).toContain('Sampled Selected-window Net Crossings (Not Auditable)');
    expect(template).toContain('Sampled Crossing History (Not Auditable)');
    expect(template).toContain('Sampled Entries (Not Auditable)');
    expect(template).toContain('Sampled Exits (Not Auditable)');
    expect(template).toContain('Sampled Net (Not Auditable)');
    expect(template).toContain('Sampled Hourly Crossings (Not Auditable)');
    expect(template).toContain('Sampled Peak Hour (Not Auditable)');
    expect(template).toContain('Sampled Top Entry Location (Not Auditable)');
    expect(template).toContain('Sampled Crossing Note (Not Auditable)');
    expect(template).toContain('Sampled Legacy Zone Activity (Not Auditable)');
    expect(template).toContain('Sampled Activity (Not Auditable)');
    expect(template).toContain('can undercount');
    expect(template).toContain('not auditable');
    expect(template).not.toMatch(/<h3>Hourly Footfall<\/h3>/);
    expect(template).not.toMatch(/<div class="i-title">Top Entry Location<\/div>/);
  });
});
