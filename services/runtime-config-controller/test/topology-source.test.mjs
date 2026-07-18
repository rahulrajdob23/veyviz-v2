import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DEFAULT_RUNTIME_CONFIG_MONGO_DB,
  DEFAULT_RUNTIME_CONFIG_MONGO_URI,
  resolveMongoDbNameFromEnv,
  resolveMongoUriFromEnv,
} from '../dist/index.js';

test('resolveMongoUriFromEnv prefers runtime-config scoped mounted URI files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'runtime-config-scoped-mongo-uri-'));
  const secretPath = join(dir, 'MONGO_URI');
  try {
    await writeFile(
      secretPath,
      '  mongodb://runtime-config-mongo:27017/veyviz_runtime_config  \n',
      'utf8',
    );

    assert.equal(
      resolveMongoUriFromEnv({
        RUNTIME_CONFIG_MONGO_URI_FILE: secretPath,
        MONGO_URI_FILE: '/does/not/matter',
        MONGO_URI: 'mongodb://placeholder:27017/veyviz',
      }),
      'mongodb://runtime-config-mongo:27017/veyviz_runtime_config',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('resolveMongoUriFromEnv prefers runtime-config scoped URI env before generic URI env', () => {
  assert.equal(
    resolveMongoUriFromEnv({
      RUNTIME_CONFIG_MONGO_URI: 'mongodb://runtime-config-mongo:27017/veyviz_runtime_config',
      MONGO_URI: 'mongodb://generic-mongo:27017/veyviz_topology',
    }),
    'mongodb://runtime-config-mongo:27017/veyviz_runtime_config',
  );
});

test('resolveMongoUriFromEnv ignores generic service Mongo settings', () => {
  assert.equal(
    resolveMongoUriFromEnv({
      MONGO_URI: 'mongodb://mongodb:27017/veyviz_prod_topology?directConnection=true',
    }),
    DEFAULT_RUNTIME_CONFIG_MONGO_URI,
  );
});

test('resolveMongoUriFromEnv defaults to runtime-config private DB URI', () => {
  assert.equal(resolveMongoUriFromEnv({}), DEFAULT_RUNTIME_CONFIG_MONGO_URI);
});

test('resolveMongoDbNameFromEnv ignores a generic MONGO_DB override', () => {
  assert.equal(
    resolveMongoDbNameFromEnv(
      'mongodb+srv://runtime-config.example/generic_default?retryWrites=true',
      {
        MONGO_URI_FILE: '/run/secrets/veyviz/MONGO_URI',
        MONGO_DB: 'veyviz_prod_topology',
      },
    ),
    'generic_default',
  );
});

test('resolveMongoDbNameFromEnv defaults to runtime-config private DB when URI has no DB', () => {
  assert.equal(
    resolveMongoDbNameFromEnv('mongodb://runtime-config-mongo:27017/?directConnection=true', {}),
    DEFAULT_RUNTIME_CONFIG_MONGO_DB,
  );
});

test('resolveMongoDbNameFromEnv prefers runtime-config scoped DB env before generic DB env', () => {
  assert.equal(
    resolveMongoDbNameFromEnv('mongodb://runtime-config-mongo:27017/generic_default', {
      RUNTIME_CONFIG_MONGO_DB: 'veyviz_runtime_config',
      MONGO_DB: 'veyviz_topology_health',
    }),
    'veyviz_runtime_config',
  );
});

test('resolveMongoDbNameFromEnv falls back to URI database when MONGO_DB is absent', () => {
  assert.equal(
    resolveMongoDbNameFromEnv(
      'mongodb://mongodb:27017/veyviz_prod_topology?directConnection=true',
      {},
    ),
    'veyviz_prod_topology',
  );
});
