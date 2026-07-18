import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  assertDefaultVisualInvariant,
  hardenRuntimeAccessibility,
  normalizeInertFocus,
  stripGeneratedAccessibility,
} from './generate-sanitized-stitch-runtime.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const generatorPath = path.join(repoRoot, 'tools', 'mobile', 'generate-sanitized-stitch-runtime.mjs');
const sourceRoot = path.join(repoRoot, 'apps', 'mobile', 'assets', 'stitch-source');
const committedRuntimePath = path.join(repoRoot, 'apps', 'mobile', 'src', 'stitch', 'runtimeScreenAssets.generated.ts');

test('adds only reversible metadata, deterministic labels, and conditional reduced motion', () => {
  const before = '<!doctype html><html><head><meta charset="utf-8"></head><body><button data-icon="bar_chart"></button><a href="#"><span class="material-symbols-rounded">notifications</span></a><button><span class="material-symbols-outlined">shield</span>HQ &gt; Sector A</button><button title="Close panel"><svg></svg></button><button><svg></svg></button><button>Save</button><button aria-label="Existing">Keep</button></body></html>';
  const after = hardenRuntimeAccessibility(before, 'e01-alert-inbox');

  assert.match(after, /<html lang="en" data-veyviz-generated-lang>/);
  assert.match(after, /<title data-veyviz-generated-title>Veyviz - E01 alert inbox<\/title>/);
  assert.match(after, /data-icon="bar_chart" aria-label="Bar chart" data-veyviz-generated-a11y-label/);
  assert.match(after, /href="#" aria-label="Notifications" data-veyviz-generated-a11y-label/);
  assert.match(after, /aria-label="HQ &gt; Sector A" data-veyviz-generated-a11y-label/);
  assert.match(after, /title="Close panel" aria-label="Close panel" data-veyviz-generated-a11y-label/);
  assert.doesNotMatch(after, /<button aria-label="[^"]+" data-veyviz-generated-a11y-label><svg>/);
  assert.doesNotMatch(after, /<button aria-label="Save"/);
  assert.match(after, /<button aria-label="Existing">Keep<\/button>/);
  assert.doesNotMatch(after, /\btabindex\s*=/i);
  assert.doesNotMatch(after, /\brole\s*=\s*["']button["']/i);
  assert.match(after, /@media \(prefers-reduced-motion: reduce\)/);
  assert.equal(stripGeneratedAccessibility(after), before);
  assert.doesNotThrow(() => assertDefaultVisualInvariant(before, after));
});

test('preserves supplied language and title without duplication', () => {
  const before = '<html lang="fr"><head><title>Operator</title></head><body><main>Etat</main></body></html>';
  const after = hardenRuntimeAccessibility(before, 'ignored-screen-id');

  assert.equal((after.match(/\blang=/g) ?? []).length, 1);
  assert.equal((after.match(/<title\b/g) ?? []).length, 1);
  assert.match(after, /<html lang="fr">/);
  assert.match(after, /<title>Operator<\/title>/);
  assert.equal(stripGeneratedAccessibility(after), before);
});

test('normalizes focus to native DOM order without creating synthetic controls', () => {
  const before = '<div tabindex="0">Panel autofocus tabindex</div><input autofocus="" tabindex="3"><button tabindex="-1">Save</button><a href="#">Help</a>';
  const after = normalizeInertFocus(before);

  assert.equal(after, '<div>Panel autofocus tabindex</div><input><button>Save</button><a href="#">Help</a>');
  assert.doesNotMatch(after, /<(?:div|input|button)\b[^>]*\b(?:autofocus|tabindex)\b/i);
  assert.doesNotMatch(after, /\brole\s*=/i);
});

test('rejects visual, content, or order changes outside tagged accessibility additions', () => {
  const before = '<html><head></head><body><p>Original</p></body></html>';
  const hardened = hardenRuntimeAccessibility(before, 'test-screen');

  assert.throws(
    () => assertDefaultVisualInvariant(before, hardened.replace('<p>Original</p>', '<p>Changed</p>')),
    /visual-affecting HTML/,
  );
});

test('full generation leaves every Stitch source byte unchanged and emits matching source hashes', () => {
  const before = snapshotTree(sourceRoot);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-stitch-a11y-'));
  const outputPath = path.join(tempRoot, 'runtime.generated.ts');

  try {
    const result = spawnSync(process.execPath, [generatorPath, `--output=${outputPath}`], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 120_000,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.deepEqual(snapshotTree(sourceRoot), before);

    const generated = fs.readFileSync(outputPath, 'utf8');
    const sourceHashes = readGeneratedJson(
      generated,
      'export const RUNTIME_SCREEN_SOURCE_SHA256',
      'export const RUNTIME_SCREEN_SHA256',
    );
    assert.equal(Object.keys(sourceHashes).length, 47);
    for (const [assetPath, expectedHash] of Object.entries(sourceHashes)) {
      const content = fs.readFileSync(path.resolve(sourceRoot, assetPath));
      assert.equal(sha256(content), expectedHash, assetPath);
    }

    const committedRuntime = readGeneratedRuntime(fs.readFileSync(committedRuntimePath, 'utf8'));
    const hardenedRuntime = readGeneratedRuntime(generated);
    assert.deepEqual(Object.keys(hardenedRuntime), Object.keys(committedRuntime));
    for (const [assetPath, runtimeHtml] of Object.entries(hardenedRuntime)) {
      assert.equal(
        stripGeneratedAccessibility(runtimeHtml),
        normalizeInertFocus(stripGeneratedAccessibility(committedRuntime[assetPath])),
        `default visual/runtime structure changed for ${assetPath}`,
      );
    }
    assert.match(generated, /data-veyviz-reduced-motion/);
    assert.match(generated, /data-veyviz-generated-image-title/);
    assert.match(generated, /data-veyviz-generated-image-label/);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

function snapshotTree(root) {
  return Object.fromEntries(
    walkFiles(root).map((filePath) => [
      path.relative(root, filePath).replaceAll(path.sep, '/'),
      { bytes: fs.statSync(filePath).size, sha256: sha256(fs.readFileSync(filePath)) },
    ]),
  );
}

function walkFiles(root) {
  return fs.readdirSync(root, { withFileTypes: true })
    .flatMap((entry) => {
      const absolutePath = path.join(root, entry.name);
      return entry.isDirectory() ? walkFiles(absolutePath) : [absolutePath];
    })
    .sort();
}

function readGeneratedJson(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(start, -1, startMarker);
  assert.notEqual(end, -1, endMarker);
  const objectStart = source.indexOf('{', start);
  const objectEnd = source.lastIndexOf(';', end);
  return JSON.parse(source.slice(objectStart, objectEnd));
}

function readGeneratedRuntime(source) {
  const resources = readGeneratedJson(
    source,
    'const RUNTIME_SCREEN_RESOURCES',
    'const RUNTIME_SCREEN_TEMPLATES',
  );
  const templates = readGeneratedJson(
    source,
    'const RUNTIME_SCREEN_TEMPLATES',
    'export const RUNTIME_SCREEN_HTML',
  );
  return Object.fromEntries(Object.entries(templates).map(([assetPath, template]) => [
    assetPath,
    template.replace(/__VEYVIZ_BUNDLED_RESOURCE_([a-f0-9]{64})__/g, (_match, resourceId) => resources[resourceId]),
  ]));
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
