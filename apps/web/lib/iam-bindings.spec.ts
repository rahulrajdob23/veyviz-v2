import {
  formatIamRoleDisplayName,
  formatIamBindingLabel,
  groupUserBindingsByPrincipal,
  listMachineBindings,
} from '@/lib/iam-bindings';
import { IAM_MESSAGES } from '@/i18n/messages/iam';

const scopeLabel = (scope: string) => scope.toUpperCase();
const roleNameById = new Map([
  ['viewer', 'Viewer'],
  ['operator', 'Operator'],
]);

describe('iam binding helpers', () => {
  it('localizes built-in role names while preserving custom role names and IDs', () => {
    const translate = (locale: 'en' | 'ar') => (key: string) => {
      const value = key
        .split('.')
        .reduce<unknown>(
          (current, segment) => (current as Record<string, unknown>)[segment],
          IAM_MESSAGES[locale].iam,
        );
      if (typeof value !== 'string') throw new Error(`Missing IAM message: ${key}`);
      return value;
    };
    const custom = { id: 'custom-role-1', name: 'Night Shift Response' };
    const builtins = [
      {
        role: { id: 'device.runtime-publisher', name: 'Device Runtime Publisher' },
        english: 'Device Runtime Publisher',
        arabic: 'ناشر وقت تشغيل الجهاز',
      },
      {
        role: { id: 'forensics.viewer', name: 'Forensics Viewer' },
        english: 'Forensics Viewer',
        arabic: 'عارض الأدلة الجنائية',
      },
      {
        role: { id: 'forensics.operator', name: 'Forensics Operator' },
        english: 'Forensics Operator',
        arabic: 'مشغل الأدلة الجنائية',
      },
      {
        role: { id: 'forensics.admin', name: 'Forensics Admin' },
        english: 'Forensics Admin',
        arabic: 'مسؤول الأدلة الجنائية',
      },
    ];

    for (const { role, english, arabic } of builtins) {
      expect(formatIamRoleDisplayName(role, translate('en'))).toBe(english);
      expect(formatIamRoleDisplayName(role, translate('ar'))).toBe(arabic);
      expect(formatIamRoleDisplayName(role)).toBe(role.name);
    }
    expect(formatIamRoleDisplayName(custom, translate('ar'))).toBe('Night Shift Response');
    expect(builtins.map(({ role }) => role.id)).toEqual([
      'device.runtime-publisher',
      'forensics.viewer',
      'forensics.operator',
      'forensics.admin',
    ]);
    expect(custom.id).toBe('custom-role-1');
  });

  it('groups user bindings with binding ids preserved', () => {
    const grouped = groupUserBindingsByPrincipal(
      [
        {
          id: 'binding-1',
          principalType: 'user',
          principalId: 'user-a',
          roleId: 'viewer',
          scope: 'global',
        },
        {
          id: 'binding-2',
          principalType: 'user',
          principalId: 'user-a',
          roleId: 'operator',
          scope: 'camera',
          scopeId: 'cam-1',
        },
      ],
      { roleNameById, scopeLabel, missingScopeId: 'missing-scope-id' },
    );

    expect(grouped.get('user-a')?.map((binding) => binding.id)).toEqual(['binding-1', 'binding-2']);
  });

  it('labels bindings with role, scope, and non-global scope id', () => {
    expect(
      formatIamBindingLabel(
        {
          id: 'binding-1',
          principalType: 'user',
          principalId: 'user-a',
          roleId: 'operator',
          scope: 'camera',
          scopeId: 'cam-1',
        },
        { roleNameById, scopeLabel, missingScopeId: 'missing-scope-id' },
      ),
    ).toBe('Operator [CAMERA:cam-1]');
  });

  it('uses localized built-in role names in binding labels and preserves custom names', () => {
    const translate = (key: string) => {
      const value = key
        .split('.')
        .reduce<unknown>(
          (current, segment) => (current as Record<string, unknown>)[segment],
          IAM_MESSAGES.ar.iam,
        );
      if (typeof value !== 'string') throw new Error(`Missing IAM message: ${key}`);
      return value;
    };
    const localizedRoles = new Map([
      [
        'forensics.viewer',
        formatIamRoleDisplayName({ id: 'forensics.viewer', name: 'Forensics Viewer' }, translate),
      ],
      ['custom-role-1', 'Night Shift Response'],
    ]);
    const options = { roleNameById: localizedRoles, scopeLabel, missingScopeId: 'missing' };

    expect(
      formatIamBindingLabel(
        {
          principalType: 'user',
          principalId: 'user-a',
          roleId: 'forensics.viewer',
          scope: 'global',
        },
        options,
      ),
    ).toBe('عارض الأدلة الجنائية [GLOBAL]');
    expect(
      formatIamBindingLabel(
        {
          principalType: 'user',
          principalId: 'user-a',
          roleId: 'custom-role-1',
          scope: 'global',
        },
        options,
      ),
    ).toBe('Night Shift Response [GLOBAL]');
  });

  it('does not collapse duplicate-looking user grants with distinct ids', () => {
    const grouped = groupUserBindingsByPrincipal(
      [
        {
          id: 'binding-a',
          principalType: 'user',
          principalId: 'user-a',
          roleId: 'viewer',
          scope: 'global',
        },
        {
          id: 'binding-b',
          principalType: 'user',
          principalId: 'user-a',
          roleId: 'viewer',
          scope: 'global',
        },
      ],
      { roleNameById, scopeLabel, missingScopeId: 'missing-scope-id' },
    );

    expect(grouped.get('user-a')).toHaveLength(2);
    expect(grouped.get('user-a')?.map((binding) => binding.id)).toEqual(['binding-a', 'binding-b']);
  });

  it('keeps client and device bindings separate from user bindings', () => {
    const bindings = [
      {
        id: 'user-binding',
        principalType: 'user' as const,
        principalId: 'user-a',
        roleId: 'viewer',
        scope: 'global' as const,
      },
      {
        id: 'client-binding',
        principalType: 'client' as const,
        principalId: 'client-a',
        roleId: 'viewer',
        scope: 'camera' as const,
        scopeId: 'cam-1',
      },
      {
        id: 'device-binding',
        principalType: 'device' as const,
        principalId: 'device-a',
        roleId: 'viewer',
        scope: 'camera' as const,
        scopeId: 'cam-2',
      },
    ];

    expect([
      ...groupUserBindingsByPrincipal(bindings, {
        roleNameById,
        scopeLabel,
        missingScopeId: 'missing-scope-id',
      }).keys(),
    ]).toEqual(['user-a']);
    expect(listMachineBindings(bindings).map((binding) => binding.id)).toEqual([
      'client-binding',
      'device-binding',
    ]);
  });
});
