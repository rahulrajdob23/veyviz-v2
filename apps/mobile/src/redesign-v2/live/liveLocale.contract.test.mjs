import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

test('a language change updates retained Live display state without changing camera or tree identity', async () => {
  const cache = new Map();
  const load = (file) => loadServiceModule(`../redesign-v2/${file}.ts`, { cache });
  const { changeAppLanguage, t } = load('i18n/translate');
  const { projectLiveCameras, buildLiveTree } = load('live/liveProjection');
  const { previewStatusLabel } = load('live/previewPolicy');
  const { cameraSectionMessage } = load('live/cameraDetailProjection');
  const { streamingHealthLabel } = load('live/records');
  const { liveData } = load('live/copy');
  const cameras = projectLiveCameras([
    { id: 'registry-1', cameraId: 'edge-1', name: 'edge-1', agentId: 'agent-1', status: 'online' },
    { id: 'registry-2', cameraId: 'edge-2', name: 'Gate A-2', agentId: 'agent-1', status: 'offline' },
  ], { camera: new Map(), site: new Map(), zone: new Map() });
  const original = JSON.stringify(cameras);
  const decision = { active: true, reason: 'streaming' };
  const before = buildLiveTree(cameras);
  assert.equal(before[0].name, 'Other cameras');
  assert.equal(cameras[0].unnamed, true);
  assert.equal(previewStatusLabel(decision, 'unavailable').label, 'Unable to connect right now');
  try {
    await changeAppLanguage('ar', 'ar-SA');
    const after = buildLiveTree(cameras);
    assert.equal(after[0].name, 'كاميرات أخرى');
    assert.equal(buildLiveTree([{ ...cameras[1], site: 'Other cameras' }])[0].name, 'Other cameras');
    assert.equal(after[0].key, before[0].key);
    assert.equal(after[0].floors[0].zones[0].key, before[0].floors[0].zones[0].key);
    assert.equal(JSON.stringify(cameras), original);
    assert.equal(previewStatusLabel(decision, 'unavailable').label, 'يتعذر الاتصال حاليًا');
    assert.equal(previewStatusLabel(decision, 'unavailable', true).label, 'الكاميرا غير متاحة');
    assert.equal(streamingHealthLabel('stream_fault'), 'عطل في البث');
    assert.equal(cameraSectionMessage('recordings', ['recordings']), 'تعذر تحميل التسجيلات. اسحب لأسفل للمحاولة مجددًا.');
    assert.equal(t('cameraCount', { count: 2, countLabel: '٢' }, 'live'), 'كاميرتان');
    assert.equal(liveData('Gate A-2'), '\u2068Gate A-2\u2069');
  } finally {
    await changeAppLanguage('en', 'en-US');
  }
});
