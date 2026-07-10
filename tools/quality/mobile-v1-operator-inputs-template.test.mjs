import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildMobileV1OperatorInputsTemplate,
  validateMobileV1OperatorInputsManifest,
  validateMobileV1OperatorInputsTemplate,
  validateCommittedMobileV1OperatorInputsTemplate,
} from './mobile-v1-operator-inputs-template.mjs';

test('mobile v1 operator inputs template is safe and held', () => {
  const template = buildMobileV1OperatorInputsTemplate();
  const result = validateMobileV1OperatorInputsTemplate(template);

  assert.equal(result.ok, true);
  assert.equal(template.status, 'template-only');
  assert.equal(template.decision, 'hold');
  assert.equal(template.areas.length, 10);
  assert.ok(template.areas.every((area) => area.providedRefs.ticket === null));
  assert.ok(template.areas.every((area) => area.requiredRefs.ticket.startsWith('ticket://mobile-v1/')));
  const pilotVolume = template.areas.find((area) => area.id === 'pilot-data-volume');
  assert.ok(pilotVolume.requiredInputs.includes('onlineCameraCountRef'));
  assert.ok(pilotVolume.requiredInputs.includes('offlineCameraCountRef'));
  assert.ok(pilotVolume.requiredInputs.includes('degradedCameraCountRef'));
  assert.ok(pilotVolume.requiredInputs.includes('occupancyRowCountRef'));
  assert.ok(pilotVolume.requiredInputs.includes('operationsEventCountRef'));
});

test('operator input manifest accepts only safe refs for every required input', () => {
  const template = buildMobileV1OperatorInputsTemplate();
  const manifest = {
    ...template,
    status: 'ready-for-live-proof-preflight',
    areas: template.areas.map((area) => ({
      ...area,
      providedRefs: {
        ticket: area.requiredRefs.ticket,
        evidence: area.requiredRefs.evidence,
        artifact: area.requiredRefs.artifact,
      },
      inputs: Object.fromEntries(
        area.requiredInputs.map((input) => [input, `evidence://mobile-v1/${area.id}/${input}`]),
      ),
    })),
  };

  const result = validateMobileV1OperatorInputsManifest(manifest);
  assert.equal(result.ok, true);
});

test('operator input manifest rejects unsafe refs and forbidden content', () => {
  const template = buildMobileV1OperatorInputsTemplate();
  const manifest = {
    ...template,
    status: 'ready-for-live-proof-preflight',
    areas: template.areas.map((area, index) => ({
      ...area,
      providedRefs: {
        ticket: index === 0 ? 'https://example.test/ticket?token=secret' : area.requiredRefs.ticket,
        evidence: area.requiredRefs.evidence,
        artifact: area.requiredRefs.artifact,
      },
      inputs: Object.fromEntries(
        area.requiredInputs.map((input) => [input, `evidence://mobile-v1/${area.id}/${input}`]),
      ),
    })),
    notes: 'bearer abc.def.ghi and rtsp://camera/private must never be accepted',
  };

  const result = validateMobileV1OperatorInputsManifest(manifest);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /providedRefs\.ticket must be a safe ref/);
  assert.match(result.errors.join('\n'), /forbidden sensitive content/);
});
test('operator input manifest rejects smuggled direct URLs and bare prefixes', () => {
  const template = buildMobileV1OperatorInputsTemplate();
  const manifest = {
    ...template,
    status: 'ready-for-live-proof-preflight',
    areas: template.areas.map((area, index) => ({
      ...area,
      providedRefs: {
        ticket: area.requiredRefs.ticket,
        evidence: index === 0 ? 'evidence://mobile-v1/https://prod.example.test/path' : area.requiredRefs.evidence,
        artifact: area.requiredRefs.artifact,
      },
      inputs: Object.fromEntries(
        area.requiredInputs.map((input, inputIndex) => [
          input,
          index === 1 && inputIndex === 0 ? 'evidence://mobile-v1/' : `evidence://mobile-v1/${area.id}/${input}`,
        ]),
      ),
    })),
  };

  const result = validateMobileV1OperatorInputsManifest(manifest);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /providedRefs\.evidence must be a safe ref/);
  assert.match(result.errors.join('\n'), /inputs\.androidLowRef must be a safe ref/);
});

test('operator input manifest rejects sensitive content added under templateNotice', () => {
  const template = buildMobileV1OperatorInputsTemplate();
  const manifest = {
    ...template,
    status: 'ready-for-live-proof-preflight',
    templateNotice: 'bearer abc.def.ghi password secret',
    areas: template.areas.map((area) => ({
      ...area,
      providedRefs: {
        ticket: area.requiredRefs.ticket,
        evidence: area.requiredRefs.evidence,
        artifact: area.requiredRefs.artifact,
      },
      inputs: Object.fromEntries(
        area.requiredInputs.map((input) => [input, `evidence://mobile-v1/${area.id}/${input}`]),
      ),
    })),
  };

  const result = validateMobileV1OperatorInputsManifest(manifest);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /forbidden sensitive content/);
});
test('operator inputs committed template check rejects drift from generated scaffold', () => {
  const template = buildMobileV1OperatorInputsTemplate();
  const target = path.join(os.tmpdir(), `veyviz-operator-inputs-${Date.now()}.json`);
  fs.writeFileSync(target, `${JSON.stringify({ ...template, decision: 'advance' }, null, 2)}\n`);
  try {
    const result = validateCommittedMobileV1OperatorInputsTemplate(target);
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /decision must remain hold|must match the generated operator inputs template/);
  } finally {
    fs.rmSync(target, { force: true });
  }
});
