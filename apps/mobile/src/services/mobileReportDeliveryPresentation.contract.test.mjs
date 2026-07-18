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

test('maps requester report lifecycle severities to truthful accepted, retrying, and failed copy', () => {
  const reportDeliveryPresentation = loadMapper();
  const accepted = reportDeliveryPresentation(notification('info'));
  const retrying = reportDeliveryPresentation(notification('warning'));
  const failed = reportDeliveryPresentation(notification('critical'));

  assert.equal(accepted.lifecycle, 'accepted');
  assert.match(accepted.title, /accepted by mail provider/i);
  assert.match(accepted.message, /recipient delivery is not yet proven/i);
  assert.equal(retrying.lifecycle, 'retrying');
  assert.match(retrying.message, /retry automatically/i);
  assert.equal(failed.lifecycle, 'failed');
  assert.match(failed.message, /requester-scoped history/i);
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
