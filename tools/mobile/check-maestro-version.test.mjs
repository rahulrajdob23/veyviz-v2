import assert from 'node:assert/strict';
import test from 'node:test';

import { parseMaestroVersion, REQUIRED_MAESTRO_VERSION } from './check-maestro-version.mjs';

test('parses only a semantic Maestro CLI version', () => {
  assert.equal(parseMaestroVersion('Maestro CLI 2.6.1'), REQUIRED_MAESTRO_VERSION);
  assert.equal(parseMaestroVersion('2.6.1\n'), REQUIRED_MAESTRO_VERSION);
  assert.equal(parseMaestroVersion('Maestro unknown'), undefined);
});
