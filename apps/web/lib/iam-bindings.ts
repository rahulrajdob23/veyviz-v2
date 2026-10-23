export type IamBindingPrincipalType = 'user' | 'client' | 'device';
export type IamBindingScope = 'global' | 'site' | 'camera' | 'zone';

export type IamPrincipalBinding = {
  id?: string;
  principalType: IamBindingPrincipalType;
  principalId: string;
  roleId: string;
  scope: IamBindingScope;
  scopeId?: string;
  constraints?: Record<string, unknown>;
};

export type IamBindingLabelOptions = {
  roleNameById: Map<string, string>;
  scopeLabel: (scope: IamBindingScope) => string;
  missingScopeId: string;
};

export type IamRoleNameTranslator = (key: string) => string;

const BUILT_IN_ROLE_NAME_KEYS: Record<string, string> = {
  'device.runtime-publisher': 'roles.builtInNames.deviceRuntimePublisher',
  'forensics.viewer': 'roles.builtInNames.forensicsViewer',
  'forensics.operator': 'roles.builtInNames.forensicsOperator',
  'forensics.admin': 'roles.builtInNames.forensicsAdmin',
};

export function formatIamRoleDisplayName(
  role: { id: string; name: string },
  translate?: IamRoleNameTranslator,
): string {
  const key = BUILT_IN_ROLE_NAME_KEYS[role.id];
  return (key && translate?.(key)) || role.name;
}

export type UserBindingView<TBinding extends IamPrincipalBinding = IamPrincipalBinding> =
  TBinding & {
    label: string;
    hasConstraints: boolean;
  };

function hasConstraints(value: unknown): boolean {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function formatIamBindingLabel(
  binding: IamPrincipalBinding,
  options: IamBindingLabelOptions,
): string {
  const roleName = options.roleNameById.get(binding.roleId) ?? binding.roleId;
  if (binding.scope === 'global') {
    return `${roleName} [${options.scopeLabel('global')}]`;
  }
  const scopeId = binding.scopeId?.trim() || options.missingScopeId;
  return `${roleName} [${options.scopeLabel(binding.scope)}:${scopeId}]`;
}

export function groupUserBindingsByPrincipal<TBinding extends IamPrincipalBinding>(
  bindings: TBinding[],
  options: IamBindingLabelOptions,
): Map<string, Array<UserBindingView<TBinding>>> {
  const grouped = new Map<string, Array<UserBindingView<TBinding>>>();
  bindings
    .filter((binding) => binding.principalType === 'user')
    .forEach((binding) => {
      const list = grouped.get(binding.principalId) ?? [];
      list.push({
        ...binding,
        label: formatIamBindingLabel(binding, options),
        hasConstraints: hasConstraints(binding.constraints),
      });
      grouped.set(binding.principalId, list);
    });
  return grouped;
}

export function listMachineBindings<TBinding extends IamPrincipalBinding>(
  bindings: TBinding[],
): TBinding[] {
  return bindings.filter((binding) => binding.principalType !== 'user');
}
