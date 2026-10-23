import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';
const options = { cache: new Map() };
const { i18n } = loadServiceModule('../redesign-v2/i18n/translate.ts', options);
const { projectOverview, projectVehicleActivity, formatMetricValue } = loadServiceModule('../redesign-v2/insights/analyticsProjection.ts', options);
const section = metrics => ({ status: 'available', metrics, points: [], buckets: [], cameras: [] });
const labels = {
  totalVisitors: 'قراءة نشاط من عينات', totalVisits: 'الزيارات', uniqueVehicles: 'اللوحات الفريدة',
  monitoredHits: 'تطابقات قائمة المراقبة', restrictedHits: 'التطابقات المقيدة',
  averageDwellMinutes: 'متوسط مدة البقاء بالدقائق',
};
test('all currently emitted visible Insights metric keys have real Arabic labels, retaining numeric meaning and excluding retired overview measures', () => {
  const fixed = i18n.getFixedT('ar', 'insights');
  const tx = (key, options) => fixed(key, options);
  const metrics = Object.keys(labels).filter(key => key !== 'totalVisitors').map((key, index) => ({ key, value: index === 4 ? 7.5 : index + 1 }));
  const original = JSON.stringify(metrics);
  const vehicle = projectVehicleActivity(section(metrics), tx, 'ar');
  assert.equal(vehicle.length, 5);
  for (const row of vehicle) {
    assert.equal(row.label, labels[row.key], row.key);
    assert.equal(row.value, formatMetricValue(metrics.find(metric => metric.key === row.key).value, undefined, 'ar'));
  }
  const overview = projectOverview(section([{ key: 'totalVisitors', value: 42 }, { key: 'avgDwellMinutes', value: 8 }, { key: 'activeZones', value: 2 }]), tx, 'ar');
  assert.equal(overview.length, 1);
  assert.equal(overview[0].label, labels.totalVisitors);
  assert.equal(JSON.stringify(metrics), original);
  assert.equal(formatMetricValue(7.5, '%', 'ar'), `${new Intl.NumberFormat('ar-u-nu-arab', { useGrouping: false, maximumFractionDigits: 20 }).format(7.5)}%`);
  assert.equal(formatMetricValue('Owner supplied value', undefined, 'ar'), 'Owner supplied value');
});
test('the dwell caption resolves EN/AR independently while leaving the metric identity and value intact', () => {
  const input = section([{ key: 'averageDwellMinutes', value: 7.5 }]);
  for (const [language, expected] of [['en', 'average dwell minutes'], ['ar', labels.averageDwellMinutes]]) {
    const fixed = i18n.getFixedT(language, 'insights');
    const [metric] = projectVehicleActivity(input, (key, options) => fixed(key, options), language);
    assert.equal(metric.key, 'averageDwellMinutes');
    assert.equal(metric.label, expected);
    assert.equal(metric.value, formatMetricValue(7.5, undefined, language));
  }
});
