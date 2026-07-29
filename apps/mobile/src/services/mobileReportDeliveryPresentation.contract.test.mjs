import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function loadMapper() {
  const sourcePath = path.join(currentDir, 'mobileReportDeliveryPresentation.ts');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports, require: () => ({}) });
  return module.exports.reportDeliveryPresentation;
}

function notification(severity) {
  return {
    id: `report-${severity}`,
    type: 'report-delivery',
    title: 'Report delivery update',
    message: 'Generic source message',
    source: 'Reports',
    resource: { resourceType: 'report-delivery', resourceId: 'delivery-1' },
    scope: { cameraId: null },
    category: 'reports',
    severity,
    read: false,
  };
}

test('withholds report handoff outcome when the notification carries no real outcome', () => {
  const reportDeliveryPresentation = loadMapper();
  for (const severity of [undefined, 'info', 'warning', 'critical']) {
    const presentation = reportDeliveryPresentation(notification(severity));
    assert.equal(presentation.lifecycle, null);
    assert.equal(presentation.title, 'Report handoff status unknown');
    assert.match(presentation.message, /no delivery outcome was provided/i);
    assert.doesNotMatch(
      `${presentation.title} ${presentation.message}`,
      /accepted|retry automatically|failed/i,
    );
  }
});

test('does not reinterpret ordinary alert notifications as report delivery', () => {
  const reportDeliveryPresentation = loadMapper();
  assert.equal(
    reportDeliveryPresentation({
      ...notification('critical'),
      type: 'alert',
      resource: { resourceType: 'alert', resourceId: 'alert-1' },
    }),
    undefined,
  );
});
