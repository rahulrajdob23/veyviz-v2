import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');

test('MQTT offer path authorizes the canonical camera before mock or live media handling', () => {
  const route = source.slice(
    source.indexOf("app.post('/signaling/offer'"),
    source.indexOf("app.post('/signaling/peer-session'"),
  );
  const authorization = route.indexOf('principalPermissionResolver.resolveConnectorTarget');
  assert.ok(authorization > 0);
  assert.ok(authorization < route.indexOf('if (MOCK_ANSWER)'));
  assert.ok(authorization < route.indexOf('publishOffer('));
  assert.ok(route.includes('if (!resolution.ok) return refuseConnectorTarget(res, resolution)'));
  assert.match(route, /ticket,\s*target\.resourceId/);
});

test('viewer renew and close require bearer verification and exact camera access', () => {
  const route = source.slice(
    source.indexOf("app.post('/signaling/peer-session'"),
    source.indexOf('const wss ='),
  );
  assert.ok(route.includes('SIGNALING_TOKEN_VERIFIER.verifyBearerJwt(bearer)'));
  assert.ok(route.includes('if (!resolution.ok) return refuseConnectorTarget(res, resolution)'));
  assert.ok(
    route.indexOf('principalPermissionResolver.resolveConnectorTarget') < route.indexOf('mq.publish('),
  );
  assert.ok(route.includes("['renew', 'close']"));
});

test('MQTT answers cannot cross camera scope or bypass binding through legacy result channels', () => {
  assert.match(
    source,
    /if\s*\(parsedTopic\.cameraId\s*&&\s*parsedTopic\.cameraId\s*!==\s*cameraId\)\s*return;/,
  );
  assert.match(source, /connectorAnswerMatches\(pending\.mqttBinding,\s*binding\)/);
  assert.match(source, /if\s*\(entry\.offer\.mqttBinding\)\s*return false;/);
  const route = source.slice(
    source.indexOf("app.post('/signaling/offer'"),
    source.indexOf("app.post('/signaling/peer-session'"),
  );
  const readiness = route.indexOf('resolveConnectorTarget(bearer,');
  assert.ok(readiness >= 0);
  assert.ok(readiness < route.indexOf('publishOffer('));
  assert.match(route, /scope:\s*signalingScope.*=\s*resolution/);
});
