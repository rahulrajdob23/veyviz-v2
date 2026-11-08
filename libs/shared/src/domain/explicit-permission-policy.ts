/** Assignable actions which no default role, token claim, wildcard or admin bypass grants. */
export const EXPLICIT_ONLY_PERMISSION_IDS = [
  'recording.files.delete',
  'platform.tenants.purge',
] as const;

export function explicitPermissionId(permission: string): string | undefined {
  const key = permission.trim().toLowerCase();
  if (key === 'recording.delete') return 'recording.files.delete';
  return EXPLICIT_ONLY_PERMISSION_IDS.find(id => id === key);
}

export function isExplicitOnlyPermission(permission: string): boolean {
  return explicitPermissionId(permission) !== undefined;
}
