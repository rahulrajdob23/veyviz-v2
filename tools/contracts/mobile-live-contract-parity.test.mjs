import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function readRepoFile(relativePath) {
  return readFile(path.join(repoRoot, relativePath), 'utf8');
}

/**
 * Pulls one `name: z....` field declaration off a schema literal, normalised so indentation and a
 * trailing comma cannot make two identical declarations look different.
 */
function fieldDeclaration(source, field, where) {
  const match = source.match(new RegExp(`^[ \\t]*${field}: (z\\.[^\\n]*?),?$`, 'm'));
  assert.ok(match, `expected a single-line '${field}' declaration in ${where}`);
  return match[1];
}

/**
 * The top-level keys of one `z.object({ ... }).strict()` literal, in declaration order.
 *
 * Derived rather than hand-listed: a hardcoded field list goes stale the moment someone adds a
 * field to both sides and forgets the list, and comparing the two derived lists is also the only
 * thing that catches the gateway GAINING a field - which the per-field loop below cannot see, and
 * which makes the contract's `.strict()` refuse a body the running endpoint accepts.
 */
function topLevelFields(source, declaration, where) {
  const start = source.indexOf(declaration);
  assert.ok(start >= 0, `expected '${declaration}' in ${where}`);
  const end = source.indexOf('\n  .strict();', start);
  assert.ok(end > start, `expected a top-level '.strict();' terminator after it in ${where}`);
  return [...source.slice(start, end).matchAll(/^ {4}(\w+):/gm)].map((match) => match[1]);
}

/**
 * `MobileLiveSessionRequestSchema` (libs/contracts) is a second, independent copy of the inline
 * `MobileWhepSessionSchema` the gateway validates `POST /api/mobile/v1/live/sessions` with. Its
 * docblock promises that a body the contract accepts is a body that endpoint's validation
 * accepts, and nothing structural keeps that true - they are two literals in two packages.
 *
 * This test is the only thing that goes red when either side moves. The real fix is for the
 * controller to import the contract schema and delete its inline copy, at which point this file
 * can be deleted with it; until then a contract-clean client can be silently refused by the live
 * endpoint (or, worse, refused by its own client-side check) with every existing suite green.
 */
test('the mobile live-session contract mirrors the gateway DTO it claims to mirror', async () => {
  const controller = await readRepoFile(
    'services/api-gateway/src/api/mobile/mobile-live.controller.ts',
  );
  const contract = await readRepoFile('libs/contracts/src/mobile-v1-p0.ts');

  assert.match(
    controller,
    /const MobileWhepSessionSchema = z/,
    'the gateway DTO this contract mirrors was renamed or removed',
  );
  assert.match(
    contract,
    /export const MobileLiveSessionRequestSchema = z/,
    'the contract schema was renamed or removed',
  );

  // The same field SET on both sides, so an added or removed field is caught and not just a
  // changed one. Compared sorted: declaration order carries no meaning to a validator, and a gate
  // that goes red on a harmless reorder is a gate people learn to ignore.
  const fields = topLevelFields(
    contract,
    'export const MobileLiveSessionRequestSchema = z',
    'libs/contracts/src/mobile-v1-p0.ts',
  );
  assert.deepEqual(
    [...fields].sort(),
    topLevelFields(
      controller,
      'const MobileWhepSessionSchema = z',
      'mobile-live.controller.ts',
    ).sort(),
    'the contract and the gateway DTO no longer carry the same request fields',
  );

  // Length limits and the quality enum: byte-identical declarations on both sides.
  // `playbackCapabilities` is excluded because the two sides deliberately differ in spelling - the
  // contract points at the shared Pack 0 payload, the gateway still inlines it - and its members
  // are compared below instead.
  for (const field of fields.filter((name) => name !== 'playbackCapabilities')) {
    assert.equal(
      fieldDeclaration(contract, field, 'libs/contracts/src/mobile-v1-p0.ts'),
      fieldDeclaration(controller, field, 'mobile-live.controller.ts'),
      `'${field}' drifted between the contract and the gateway DTO`,
    );
  }

  // The two decode dimensions live on the shared Pack 0 payload, not on the mobile schema.
  const media = await readRepoFile('libs/contracts/src/media-endpoints-v3.ts');
  for (const field of ['maxDecodeWidth', 'maxDecodeHeight']) {
    assert.equal(
      fieldDeclaration(media, field, 'libs/contracts/src/media-endpoints-v3.ts'),
      fieldDeclaration(controller, field, 'mobile-live.controller.ts'),
      `'${field}' drifted between the contract and the gateway DTO`,
    );
  }

  // The codec vocabulary lives once in media-endpoints-v3 and three times inline in the
  // controller (videoCodecs, hardwareVideoCodecs, softwareVideoCodecs). Narrowing the shared one
  // below the gateway's five would make a VP9-capable viewer fail its own client-side check.
  const declared = media.match(/VIEWER_VIDEO_CODECS\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(declared, 'VIEWER_VIDEO_CODECS declaration moved or changed shape');
  const sharedCodecs = declared[1]
    .split(',')
    .map((value) => value.trim().replace(/^'|'$/g, ''))
    .filter(Boolean);

  const gatewayCodecEnums = [
    ...controller.matchAll(/z\n?\s*\.array\(z\.enum\(\[([\s\S]*?)\]\)\)/g),
  ];
  assert.equal(
    gatewayCodecEnums.length,
    3,
    'expected exactly three inline codec enums in the gateway DTO',
  );
  for (const [, body] of gatewayCodecEnums) {
    assert.deepEqual(
      body
        .split(',')
        .map((value) => value.trim().replace(/^'|'$/g, ''))
        .filter(Boolean),
      sharedCodecs,
      'the gateway codec enum and VIEWER_VIDEO_CODECS drifted',
    );
  }
});
