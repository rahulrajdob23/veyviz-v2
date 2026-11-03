/**
 * Registered V2 handlers must be cataloged; future declarations must remain absent.
 *
 * Implemented routes must appear in the generated catalog. Future declarations must stay absent
 * until handlers or senders exist. The source inventory and compiled catalog are checked together.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MEASUREMENT_V2_COMMANDS,
  MEASUREMENT_V2_EPISODE_COMMANDS,
  MEASUREMENT_V2_INGEST_COMMANDS,
  MEASUREMENT_V2_TOPOLOGY_COMMANDS,
  measurementV2AlertIdempotencyKey,
} from '../dist/measurement-v2-commands.js';
// Default import, not named: the generated catalog compiles to CommonJS and node's ESM lexer does
// not surface its bindings as named exports.
import generatedCatalog from '../dist/generated/internal-command-catalog.js';

const { INTERNAL_COMMANDS, INTERNAL_COMMAND_SET } = generatedCatalog;

/**
 * This file imports `../dist`, so `node --test` run against it DIRECTLY reports on whatever was
 * last built — which can be a build that predates the change under test. The package script builds
 * first, so the shipped gate is sound; a direct run is the hole, and a direct run is how a mutation
 * gets swept. During round 1 exactly that produced a GREEN under a change nobody had compiled.
 *
 * Importing from source instead is not available: these are TypeScript modules. So the artifact is
 * required to be newer than the source it was built from, and a missing dist throws here rather
 * than passing quietly.
 */
test('the dist artifacts under test were built from the current sources', () => {
  const sourceDir = path.dirname(fileURLToPath(import.meta.url));
  for (const module of ['measurement-v2-commands']) {
    const source = fs.statSync(path.join(sourceDir, `${module}.ts`)).mtimeMs;
    const built = fs.statSync(path.join(sourceDir, '..', 'dist', `${module}.js`)).mtimeMs;
    assert.ok(
      built >= source,
      `dist/${module}.js is older than src/${module}.ts — build the package before running this file`,
    );
  }
});

test('every declared V2 command name is unique', () => {
  const names = Object.values(MEASUREMENT_V2_COMMANDS);
  assert.equal(new Set(names).size, names.length);
});

test('the three groups compose into the whole surface with nothing dropped', () => {
  const grouped = [
    ...Object.values(MEASUREMENT_V2_TOPOLOGY_COMMANDS),
    ...Object.values(MEASUREMENT_V2_INGEST_COMMANDS),
    ...Object.values(MEASUREMENT_V2_EPISODE_COMMANDS),
  ].sort();
  assert.deepEqual(Object.values(MEASUREMENT_V2_COMMANDS).sort(), grouped);
});

test('implemented V2 commands are cataloged while unimplemented doors remain absent', () => {
  // Guard the guard: an empty or missing catalog would make the assertions below vacuously true.
  assert.ok(INTERNAL_COMMAND_SET instanceof Set, 'generated catalog did not load');
  assert.ok(
    INTERNAL_COMMANDS.length > 100,
    'generated catalog looks empty; the check below would pass on nothing',
  );

  const implemented = new Set([
    MEASUREMENT_V2_TOPOLOGY_COMMANDS.projectConfiguration,
    MEASUREMENT_V2_INGEST_COMMANDS.submitFrame,
    MEASUREMENT_V2_INGEST_COMMANDS.submitFrameDurable,
    MEASUREMENT_V2_INGEST_COMMANDS.submitAssignedFrame,
    MEASUREMENT_V2_INGEST_COMMANDS.submitCrossingObservation,
    ...Object.values(MEASUREMENT_V2_EPISODE_COMMANDS),
  ]);
  for (const command of Object.values(MEASUREMENT_V2_COMMANDS)) {
    assert.equal(
      INTERNAL_COMMAND_SET.has(command),
      implemented.has(command),
      `${command} catalog registration does not match its implemented door`,
    );
  }
});

test('command names address the bounded context that owns the data', () => {
  for (const command of Object.values(MEASUREMENT_V2_TOPOLOGY_COMMANDS)) {
    assert.ok(
      command.startsWith('analytics.'),
      `${command} must address the measurement authority`,
    );
  }
  for (const command of Object.values(MEASUREMENT_V2_INGEST_COMMANDS)) {
    assert.ok(
      command.startsWith('analytics.'),
      `${command} must address the measurement authority`,
    );
  }
  for (const command of Object.values(MEASUREMENT_V2_EPISODE_COMMANDS)) {
    assert.ok(command.startsWith('alerts.'), `${command} must address the alert authority`);
  }
});

test('the alert idempotency key is tenant + rule + episode, in that order', () => {
  assert.equal(measurementV2AlertIdempotencyKey('t1', 'r1', 'ep1'), 't1:r1:ep1');
  assert.notEqual(
    measurementV2AlertIdempotencyKey('t1', 'r1', 'ep1'),
    measurementV2AlertIdempotencyKey('t2', 'r1', 'ep1'),
    'the key must be tenant-scoped: two tenants must never collide on one alert',
  );
});

test('no two distinct triples produce the same alert idempotency key', () => {
  // The counterexample a plain join has: shift the separator across a component boundary.
  assert.notEqual(
    measurementV2AlertIdempotencyKey('t', 'r:1', 'ep'),
    measurementV2AlertIdempotencyKey('t', 'r', '1:ep'),
    'a colon inside a component must not merge two distinct triples into one key',
  );
  // The counterexample the HALF fix has, and it is here because the half fix is the obvious one.
  // Escaping ':' while leaving '\' alone is still not injective: a component ending in a backslash
  // makes the separator that follows it read as an escaped colon. Found by brute force after a
  // hand-picked pair failed to discriminate it — recorded so the next reader does not re-derive it.
  assert.notEqual(
    measurementV2AlertIdempotencyKey('', '\\', ':'),
    measurementV2AlertIdempotencyKey('', ':\\', ''),
    'the escape character must itself be escaped, or the collision simply moves',
  );
  // Injective across the whole set, not merely on the two pairs named above. The alphabet is built
  // from the separator, the escape character and their two-character combinations, because those
  // are the only characters that can move a boundary; the empty component is in it because an empty
  // tenant or episode id is the shape that makes the shortest collision.
  const parts = ['', 'a', ':', '\\', 'a:', 'a\\', ':a', '\\a', '\\:', ':\\', '::', '\\\\'];
  const keys = parts.flatMap((x) =>
    parts.flatMap((y) => parts.map((z) => measurementV2AlertIdempotencyKey(x, y, z))),
  );
  // Both controls are load-bearing and were measured to discriminate different things: the size
  // check catches a comprehension that stopped producing triples, and the alphabet below 12 entries
  // stops separating the half fix from the real one.
  assert.equal(parts.length, 12, 'the alphabet shrank; a smaller one passes the half fix');
  assert.equal(keys.length, 1728, 'the injectivity sweep stopped covering its own input set');
  assert.equal(new Set(keys).size, keys.length, 'two distinct triples produced one key');
});
