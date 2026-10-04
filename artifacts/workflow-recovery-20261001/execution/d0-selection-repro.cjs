const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync('apps/web/components/drawing/VideoCanvasOverlay.tsx', 'utf8');
const start = source.indexOf("  function finishShape(type: 'polygon' | 'line', points = currentPoints) {");
const end = source.indexOf('\n  const handleDoubleClick', start);
assert.ok(start >= 0 && end > start, 'source function not found');
const fn = source.slice(start, end)
  .replace("type: 'polygon' | 'line'", 'type')
  .replace('const newRoi: ROI', 'const newRoi');
let rois = [];
let selectedId = null;
const context = {
  currentPoints: [{ x: .1, y: .1 }, { x: .8, y: .1 }, { x: .5, y: .8 }],
  drawModeForIntent: () => 'polygon', ruleIntent: 'queue_zone',
  crypto: { randomUUID: () => 'fresh-geometry' }, rois,
  polygonName: 'Fresh rule', selectedToolPreset: { color: '#00bcd4' },
  ruleObjectClass: 'person', countBehaviorForIntent: () => 'none',
  setRois: (update) => { rois = update(rois); },
  setSelectedRoiId: (id) => { selectedId = id; },
  setCurrentPoints: () => {}, setCalibrationDirty: () => {}, toast: () => {},
  UI_TEXT: {},
};
vm.runInNewContext(fn + '\nfinishShape("polygon");', context);
assert.equal(rois.length, 1, 'creation must succeed before checking selection');
assert.equal(selectedId, rois[0].id, 'D01: newly completed shape must be selected');
console.log('PASS D01 isolated source-function selection check (substituted dependencies)');
