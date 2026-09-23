import assert from 'node:assert/strict';
import { AiSessionControl } from './ai-session-control.js';

async function main() {
const claims = { tenant: 't', agentId: 'a', cameraId: 'c', ticketKind: 'lease', sessionId: 's', revision: 1, leaseExpiresAt: 300 };
const input = { tenantId: 't', agentId: 'a', cameraId: 'c', token: `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature` };
let publishes = 0;
const control = new AiSessionControl(async () => { publishes++; }, 40);
const applied = control.apply(input);
const duplicate = control.apply(input);
control.acknowledge('tenants/other/agents/a/cameras/c/ai-sessions/ack', Buffer.from(JSON.stringify({ sessionId: 's', revision: 1, appliedExpiry: 300 })), false);
control.acknowledge('tenants/t/agents/a/cameras/c/ai-sessions/ack', Buffer.from(JSON.stringify({ sessionId: 's', revision: 1, appliedExpiry: 300 })), false);
assert.equal((await applied).revision, 1);
assert.equal((await duplicate).revision, 1);
assert.equal(publishes, 1);
await assert.rejects(control.apply({ ...input, tenantId: 'other' }), /invalid_control/);
const timed = control.apply(input);
control.acknowledge('tenants/t/agents/a/cameras/c/ai-sessions/ack', Buffer.from(JSON.stringify({ sessionId: 's', revision: 1, appliedExpiry: 300 })), true);
await assert.rejects(timed, /connector_ack_timeout/);
console.log('AI session control checks passed');
}
void main().catch((error) => { console.error(error); process.exitCode = 1; });
