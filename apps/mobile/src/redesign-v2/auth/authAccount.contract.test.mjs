import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { createSelectedAccount, parseSelectedAccount } = loadServiceModule(
  '../redesign-v2/auth/authAccount.ts',
);

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test('selected account construction rejects an empty tenant binding', () => {
  assert.equal(
    createSelectedAccount({
      tenantId: '   ',
      tenantLabel: 'Ghost workspace',
      email: 'owner@example.com',
    }),
    null,
  );
});

test('selected account construction trims and preserves the discovered tenant', () => {
  assert.deepEqual(
    plain(
      createSelectedAccount({
        tenantId: ' tenant-a ',
        tenantLabel: ' KGF Studio ',
        email: ' Owner@Example.com ',
      }),
    ),
    {
      tenantId: 'tenant-a',
      tenantLabel: 'KGF Studio',
      email: 'Owner@Example.com',
    },
  );
});

test('persisted account context is validated before password fallback can use it', () => {
  assert.equal(
    parseSelectedAccount(
      JSON.stringify({
        tenantId: '',
        tenantLabel: 'Ghost workspace',
        email: 'owner@example.com',
      }),
    ),
    null,
  );
  assert.deepEqual(
    plain(
      parseSelectedAccount(
        JSON.stringify({
          tenantId: 'tenant-a',
          tenantLabel: 'KGF Studio',
          email: 'owner@example.com',
        }),
      ),
    ),
    {
      tenantId: 'tenant-a',
      tenantLabel: 'KGF Studio',
      email: 'owner@example.com',
    },
  );
});
