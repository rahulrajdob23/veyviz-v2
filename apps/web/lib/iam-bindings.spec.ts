import {
  formatIamBindingLabel,
  groupUserBindingsByPrincipal,
  listMachineBindings,
} from '@/lib/iam-bindings';

const scopeLabel = (scope: string) => scope.toUpperCase();
const roleNameById = new Map([
  ['viewer', 'Viewer'],
  ['operator', 'Operator'],
]);

describe('iam binding helpers', () => {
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
