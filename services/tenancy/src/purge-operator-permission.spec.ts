import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import type { ClientProxy } from '@nestjs/microservices';
import { Observable } from 'rxjs';
import { IamIdentityProvisioner } from './iam-identity-provisioner';

let reply: unknown;
let sent: Array<{ command: string; payload: Record<string, unknown> }>;
class PurgePermissionClient extends IamIdentityProvisioner {
  protected override createClient(): ClientProxy {
    return {
      send: (pattern: { cmd: string }, payload: Record<string, unknown>) => new Observable(subscriber => {
        sent.push({ command: pattern.cmd, payload });
        if (reply instanceof Error) subscriber.error(reply);
        else { subscriber.next(reply); subscriber.complete(); }
      }),
      close: async () => undefined,
    } as unknown as ClientProxy;
  }
}
const envKeys = ['IAM_INTERNAL_SERVICE_TOKEN', 'IAM_INTERNAL_SERVICE_TOKEN_FILE'] as const;
const previous = new Map(envKeys.map(key => [key, process.env[key]]));
beforeEach(() => {
  process.env.IAM_INTERNAL_SERVICE_TOKEN = 'synthetic-iam-token';
  delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
  sent = [];
});
afterEach(() => previous.forEach((value, key) => {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}));

test('purge operator resolution uses a fresh canonical IAM grant in the operator realm on every call', async () => {
  const client = new PurgePermissionClient();
  reply = { data: ['platform.tenants.purge'] };
  assert.equal(await client.resolvePurgeOperatorPermission('operators', 'operator-b'), true);
  reply = { data: ['platform.tenants.delete'] };
  assert.equal(await client.resolvePurgeOperatorPermission('operators', 'operator-b'), false);
  assert.equal(sent.length, 2);
  for (const call of sent) assert.deepEqual(call, {
    command: 'iam.permissions.resolve', payload: {
      internalToken: 'synthetic-iam-token', tenantId: 'operators', body: { principalType: 'user', principalId: 'operator-b' },
    },
  });
  await client.onModuleDestroy();
});

test('malformed and failed fresh IAM replies cannot authorize physical purge', async () => {
  const client = new PurgePermissionClient();
  for (const value of [{ allowed: true }, { data: [42, 'platform.tenants.purge'] }, ['platform.tenants.purge'], new Error('owner unavailable')]) {
    reply = value;
    await assert.rejects(() => client.resolvePurgeOperatorPermission('operators', 'operator-b'));
  }
  await client.onModuleDestroy();
});
