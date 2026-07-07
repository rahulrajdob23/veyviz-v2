'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/hooks/use-toast';
import { CANONICAL_PERMISSION_CATALOG } from '@veyviz/shared';

type Permission = {
  id?: string;
  key: string;
  service?: string;
  resource?: string;
  description?: string;
  resourceType?: string;
  action?: string;
};

type Role = {
  id: string;
  name: string;
  description?: string;
  status?: string;
  builtIn?: boolean;
  permissionIds?: string[];
};

type Binding = {
  id: string;
  principalType: 'user' | 'client' | 'device';
  principalId: string;
  roleId: string;
  scope: 'global' | 'site' | 'camera' | 'zone';
  scopeId?: string;
  constraints?: Record<string, unknown>;
};

type Revocation = {
  sid?: string;
  jti?: string;
  reason?: string;
  revokedAt?: string;
};

type AuditRow = {
  action: string;
  decision: 'allow' | 'deny';
  actorId: string;
  reason?: string;
  createdAt?: string;
};

type UserPrincipalOption = {
  id: string;
  sub: string;
  email?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  enabled?: boolean;
};

const asArray = <T,>(value: unknown): T[] => {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === 'object' && Array.isArray((value as { data?: unknown }).data)) {
    return (value as { data: T[] }).data;
  }
  return [];
};

const getErrorStatus = (error: unknown): number | undefined => {
  if (!error || typeof error !== 'object') return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
};

async function readJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    cache: 'no-store',
    ...init,
  });
  if (!response.ok) {
    let detail = (await response.text()).trim();
    if (detail.startsWith('{')) {
      try {
        const parsed = JSON.parse(detail) as {
          detail?: unknown;
          message?: unknown;
          title?: unknown;
        };
        detail =
          (typeof parsed.detail === 'string' && parsed.detail.trim()) ||
          (typeof parsed.message === 'string' && parsed.message.trim()) ||
          (typeof parsed.title === 'string' && parsed.title.trim()) ||
          detail;
      } catch {
        // keep raw detail string
      }
    }
    const error = new Error(
      detail || `Request failed (${response.status})`,
    ) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return (await response.json()) as T;
}

const PERMISSION_CATALOG = CANONICAL_PERMISSION_CATALOG;

const SERVICE_OPTIONS = Object.keys(PERMISSION_CATALOG);
const RESOURCE_OPTIONS_BY_SERVICE = Object.fromEntries(
  Object.entries(PERMISSION_CATALOG).map(([service, resourceMap]) => [
    service,
    Object.keys(resourceMap),
  ]),
) as Record<string, string[]>;
const ACTION_OPTIONS = Array.from(
  new Set(
    Object.values(PERMISSION_CATALOG)
      .flatMap((resourceMap) => Object.values(resourceMap))
      .flatMap((actions) => actions),
  ),
).sort((a, b) => a.localeCompare(b));

export function IamManager() {
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [bindings, setBindings] = useState<Binding[]>([]);
  const [revocations, setRevocations] = useState<Revocation[]>([]);
  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshWarning, setRefreshWarning] = useState<string | null>(null);
  const [userLookupQuery, setUserLookupQuery] = useState('');
  const [userLookupOptions, setUserLookupOptions] = useState<UserPrincipalOption[]>([]);
  const [userLookupLoading, setUserLookupLoading] = useState(false);

  const [permissionDraft, setPermissionDraft] = useState({
    service: '',
    resource: '',
    description: '',
    resourceType: '',
    action: '',
  });
  const [roleDraft, setRoleDraft] = useState({
    name: '',
    description: '',
    permissionIds: [] as string[],
  });
  const [rolePermissionFilter, setRolePermissionFilter] = useState('');
  const [bindingDraft, setBindingDraft] = useState<{
    principalType: 'user' | 'client' | 'device';
    principalId: string;
    roleId: string;
    scope: 'global' | 'site' | 'camera' | 'zone';
    scopeId: string;
    constraintsText: string;
  }>({
    principalType: 'user',
    principalId: '',
    roleId: '',
    scope: 'global',
    scopeId: '',
    constraintsText: '',
  });
  const [revocationDraft, setRevocationDraft] = useState({
    sid: '',
    jti: '',
    reason: '',
  });

  const refresh = useCallback(async () => {
    setLoading(true);
    setRefreshWarning(null);

    const calls = [
      { section: 'permissions', path: '/web-api/iam/permissions' },
      { section: 'roles', path: '/web-api/iam/roles' },
      { section: 'bindings', path: '/web-api/iam/bindings' },
      { section: 'revocations', path: '/web-api/iam/revocations' },
      { section: 'audit', path: '/web-api/iam/audit?limit=100' },
    ] as const;

    const requests = await Promise.allSettled(calls.map((entry) => readJson<unknown>(entry.path)));
    requests.forEach((result, index) => {
      if (result.status !== 'fulfilled') return;
      const section = calls[index].section;
      if (section === 'permissions') setPermissions(asArray<Permission>(result.value));
      if (section === 'roles') setRoles(asArray<Role>(result.value));
      if (section === 'bindings') setBindings(asArray<Binding>(result.value));
      if (section === 'revocations') setRevocations(asArray<Revocation>(result.value));
      if (section === 'audit') setAuditRows(asArray<AuditRow>(result.value));
    });

    const failed = requests
      .map((result, index) => ({ result, section: calls[index].section }))
      .filter(
        (
          entry,
        ): entry is {
          result: PromiseRejectedResult;
          section: (typeof calls)[number]['section'];
        } => entry.result.status === 'rejected',
      );
    if (failed.length) {
      console.warn('IAM refresh partially failed', failed);
      const failedSummary = failed
        .map((entry) => {
          const status = getErrorStatus(entry.result.reason);
          return status ? `${entry.section} (${status})` : entry.section;
        })
        .join(', ');
      setRefreshWarning(`Some IAM sections failed to load: ${failedSummary}.`);
      const hasCriticalFailure = failed.some(
        (entry) => entry.section === 'permissions' || entry.section === 'roles' || entry.section === 'bindings',
      );
      if (hasCriticalFailure) {
        toast({
          title: 'Unable to load IAM settings',
          description:
            'Core IAM sections failed to load. Check IAM API permissions for this admin user.',
          variant: 'destructive',
        });
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const permissionOptions = useMemo(
    () =>
      permissions
        .map((item) => item.key)
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b)),
    [permissions],
  );
  const filteredPermissionOptions = useMemo(() => {
    const query = rolePermissionFilter.trim().toLowerCase();
    if (!query) return permissionOptions;
    return permissionOptions.filter((permissionId) =>
      permissionId.toLowerCase().includes(query),
    );
  }, [permissionOptions, rolePermissionFilter]);
  const principalIdHelp = useMemo(() => {
    if (bindingDraft.principalType === 'device') {
      return 'For device bindings, use device id (x-device-id), not serial label.';
    }
    if (bindingDraft.principalType === 'client') {
      return 'For client bindings, use OAuth client id (service account/client credential principal).';
    }
    return 'For user bindings, search by email/name and select user. System stores stable user id (sub).';
  }, [bindingDraft.principalType]);
  const standardPermissionId = useMemo(() => {
    const service = permissionDraft.service.trim().toLowerCase();
    const resource = permissionDraft.resource.trim().toLowerCase();
    const action = permissionDraft.action.trim().toLowerCase();
    if (!service || !resource || !action) return '';
    return `${service}.${resource}.${action}`;
  }, [permissionDraft.action, permissionDraft.resource, permissionDraft.service]);
  const resourceOptionsForService = useMemo(() => {
    const service = permissionDraft.service.trim().toLowerCase();
    if (!service) return [];
    return RESOURCE_OPTIONS_BY_SERVICE[service] ?? [];
  }, [permissionDraft.service]);
  const actionOptionsForSelection = useMemo(() => {
    const service = permissionDraft.service.trim().toLowerCase();
    const resource = permissionDraft.resource.trim().toLowerCase();
    if (!service || !resource) return [];
    const resourceMap = PERMISSION_CATALOG[service as keyof typeof PERMISSION_CATALOG];
    if (!resourceMap) return [];
    return (resourceMap[resource as keyof typeof resourceMap] ?? []) as string[];
  }, [permissionDraft.resource, permissionDraft.service]);
  const userLookupHint = useMemo(() => {
    if (bindingDraft.principalType !== 'user') return '';
    const query = userLookupQuery.trim();
    if (query.length < 2) {
      return 'Type at least 2 characters (email, username, or name) to search users.';
    }
    if (userLookupLoading) return 'Searching users...';
    if (!userLookupOptions.length) {
      return 'No users found (or lookup unavailable). You can still paste user email/sub manually.';
    }
    return `${userLookupOptions.length} user(s) found. Select one to bind role by stable sub.`;
  }, [
    bindingDraft.principalType,
    userLookupLoading,
    userLookupOptions.length,
    userLookupQuery,
  ]);

  const formatUserOptionLabel = useCallback((item: UserPrincipalOption) => {
    const fullName = `${item.firstName ?? ''} ${item.lastName ?? ''}`.trim();
    const identity = item.email?.trim() || item.username?.trim() || item.sub;
    if (fullName) {
      return `${fullName} (${identity})`;
    }
    return identity;
  }, []);

  const createPermission = async () => {
    const key = standardPermissionId;
    if (!key) {
      toast({
        title: 'Permission ID missing',
        description: 'Select service/resource/action. Custom free-form IDs are disabled.',
        variant: 'destructive',
      });
      return;
    }

    const service = permissionDraft.service.trim().toLowerCase() || undefined;
    const resource = permissionDraft.resource.trim().toLowerCase() || undefined;
    const action = permissionDraft.action.trim().toLowerCase() || undefined;

    try {
      await readJson('/web-api/iam/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key,
          service,
          resource,
          action,
          description: permissionDraft.description.trim() || undefined,
          resourceType: permissionDraft.resourceType.trim() || undefined,
        }),
      });
      setPermissionDraft({
        service: '',
        resource: '',
        description: '',
        resourceType: '',
        action: '',
      });
      toast({ title: 'Permission saved' });
      await refresh();
    } catch (error) {
      console.warn('Permission create failed', error);
      toast({
        title: 'Permission save failed',
        description:
          error instanceof Error ? error.message : 'Check service/resource/action values.',
        variant: 'destructive',
      });
    }
  };

  const deletePermission = async (permissionId: string) => {
    try {
      await readJson(`/web-api/iam/permissions/${encodeURIComponent(permissionId)}`, {
        method: 'DELETE',
      });
      toast({ title: 'Permission removed' });
      await refresh();
    } catch (error) {
      console.warn('Permission delete failed', error);
      toast({ title: 'Permission delete failed', variant: 'destructive' });
    }
  };

  const createRole = async () => {
    const name = roleDraft.name.trim();
    if (!name) return;
    const permissionIds = roleDraft.permissionIds;
    if (!permissionIds.length) {
      toast({
        title: 'Role permissions required',
        description: 'Select at least one permission for the role.',
        variant: 'destructive',
      });
      return;
    }
    const knownPermissionKeys = new Set(permissionOptions);
    const unknownPermissionIds = permissionIds.filter((item) => !knownPermissionKeys.has(item));
    if (unknownPermissionIds.length) {
      toast({
        title: 'Unknown permission IDs',
        description: `Create these first in Permission definitions: ${unknownPermissionIds.join(', ')}`,
        variant: 'destructive',
      });
      return;
    }
    try {
      await readJson('/web-api/iam/roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          description: roleDraft.description.trim() || undefined,
          permissionIds,
          status: 'active',
        }),
      });
      setRoleDraft({ name: '', description: '', permissionIds: [] });
      toast({ title: 'Role saved' });
      await refresh();
    } catch (error) {
      console.warn('Role create failed', error);
      toast({
        title: 'Role save failed',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    }
  };

  const toggleRolePermission = useCallback((permissionId: string) => {
    setRoleDraft((prev) => {
      const exists = prev.permissionIds.includes(permissionId);
      if (exists) {
        return {
          ...prev,
          permissionIds: prev.permissionIds.filter((item) => item !== permissionId),
        };
      }
      return {
        ...prev,
        permissionIds: [...prev.permissionIds, permissionId].sort((a, b) => a.localeCompare(b)),
      };
    });
  }, []);

  const deleteRole = async (roleId: string) => {
    try {
      await readJson(`/web-api/iam/roles/${encodeURIComponent(roleId)}`, {
        method: 'DELETE',
      });
      toast({ title: 'Role removed' });
      await refresh();
    } catch (error) {
      console.warn('Role delete failed', error);
      toast({ title: 'Role delete failed', variant: 'destructive' });
    }
  };

  const migrateLegacyRolePermissions = async () => {
    try {
      const result = await readJson<{ updatedRoles?: number; updatedMappings?: number }>(
        '/web-api/iam/roles/migrate-legacy-permissions',
        { method: 'POST' },
      );
      toast({
        title: 'Legacy role permissions migrated',
        description: `roles updated: ${result.updatedRoles ?? 0}, mappings written: ${result.updatedMappings ?? 0}`,
      });
      await refresh();
    } catch (error) {
      console.warn('Legacy permission migration failed', error);
      toast({ title: 'Legacy migration failed', variant: 'destructive' });
    }
  };

  useEffect(() => {
    if (bindingDraft.principalType !== 'user') {
      setUserLookupLoading(false);
      setUserLookupOptions([]);
      return;
    }
    const query = userLookupQuery.trim();
    if (query.length < 2) {
      setUserLookupLoading(false);
      setUserLookupOptions([]);
      return;
    }

    const timeoutId = setTimeout(() => {
      setUserLookupLoading(true);
      void readJson<unknown>(
        `/web-api/iam/principals/users?query=${encodeURIComponent(query)}&limit=20`,
      )
        .then((response) => {
          setUserLookupOptions(asArray<UserPrincipalOption>(response));
        })
        .catch((error) => {
          console.warn('IAM user lookup failed', error);
          setUserLookupOptions([]);
        })
        .finally(() => {
          setUserLookupLoading(false);
        });
    }, 250);

    return () => clearTimeout(timeoutId);
  }, [bindingDraft.principalType, userLookupQuery]);

  const createBinding = async () => {
    const principalId = bindingDraft.principalId.trim();
    const roleId = bindingDraft.roleId.trim();
    if (!principalId || !roleId) return;
    let constraints: Record<string, unknown> | undefined;
    const constraintsText = bindingDraft.constraintsText.trim();
    if (constraintsText) {
      try {
        const parsed = JSON.parse(constraintsText) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Constraints must be a JSON object');
        }
        constraints = parsed as Record<string, unknown>;
      } catch {
        toast({
          title: 'Invalid constraints JSON',
          description: 'Use a valid JSON object or leave constraints blank.',
          variant: 'destructive',
        });
        return;
      }
    }
    try {
      await readJson('/web-api/iam/bindings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          principalType: bindingDraft.principalType,
          principalId,
          roleId,
          scope: bindingDraft.scope,
          scopeId:
            bindingDraft.scope === 'global' ? undefined : bindingDraft.scopeId.trim() || undefined,
          constraints,
        }),
      });
      setBindingDraft((prev) => ({
        ...prev,
        principalId: '',
        roleId: '',
        scopeId: '',
        constraintsText: '',
      }));
      toast({ title: 'Binding saved' });
      await refresh();
    } catch (error) {
      console.warn('Binding create failed', error);
      toast({ title: 'Binding save failed', variant: 'destructive' });
    }
  };

  const deleteBinding = async (bindingId: string) => {
    try {
      await readJson(`/web-api/iam/bindings/${encodeURIComponent(bindingId)}`, {
        method: 'DELETE',
      });
      toast({ title: 'Binding removed' });
      await refresh();
    } catch (error) {
      console.warn('Binding delete failed', error);
      toast({ title: 'Binding delete failed', variant: 'destructive' });
    }
  };

  const createRevocation = async () => {
    const sid = revocationDraft.sid.trim();
    const jti = revocationDraft.jti.trim();
    if (!sid && !jti) {
      toast({ title: 'Provide sid or jti', variant: 'destructive' });
      return;
    }
    try {
      await readJson('/web-api/iam/revocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sid: sid || undefined,
          jti: jti || undefined,
          reason: revocationDraft.reason.trim() || undefined,
        }),
      });
      setRevocationDraft({ sid: '', jti: '', reason: '' });
      toast({ title: 'Revocation applied' });
      await refresh();
    } catch (error) {
      console.warn('Revocation create failed', error);
      toast({ title: 'Revocation failed', variant: 'destructive' });
    }
  };

  return (
    <section className="border-border/70 bg-card dark:bg-card/60 space-y-6 rounded-xl border p-6 shadow-sm">
      <header>
        <h2 className="text-base font-bold uppercase tracking-wide">
          Identity & access management
        </h2>
        <p className="text-muted-foreground mt-1 text-xs font-medium">
          Manage permissions, roles, bindings, forced revocations, and security audit trail.
        </p>
        {refreshWarning && (
          <div className="border-destructive/40 bg-destructive/10 text-destructive mt-3 rounded-md border px-3 py-2 text-xs">
            {refreshWarning}
          </div>
        )}
      </header>

      {loading ? (
        <p className="text-muted-foreground text-sm">Loading IAM settings...</p>
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              <Label>Permission definitions</Label>
              <p className="text-muted-foreground text-xs">
                Standard format is <span className="font-mono">service.resource.action</span>. Fill
                service/resource/action to generate it automatically. Unknown service/resource/action
                combinations are blocked by backend catalog validation.
              </p>
              <div className="grid gap-2 md:grid-cols-2">
                <select
                  className="border-border/60 bg-background rounded-md border p-2 text-sm"
                  value={permissionDraft.service}
                  onChange={(e) =>
                    setPermissionDraft((prev) => ({
                      ...prev,
                      service: e.target.value,
                      resource: '',
                      action: '',
                    }))
                  }
                >
                  <option value="">select service</option>
                  {SERVICE_OPTIONS.map((service) => (
                    <option key={service} value={service}>
                      {service}
                    </option>
                  ))}
                </select>
                <select
                  className="border-border/60 bg-background rounded-md border p-2 text-sm"
                  value={permissionDraft.resource}
                  onChange={(e) =>
                    setPermissionDraft((prev) => ({ ...prev, resource: e.target.value }))
                  }
                  disabled={!permissionDraft.service}
                >
                  <option value="">select resource</option>
                  {resourceOptionsForService.map((resource) => (
                    <option key={resource} value={resource}>
                      {resource}
                    </option>
                  ))}
                </select>
                <select
                  className="border-border/60 bg-background rounded-md border p-2 text-sm"
                  value={permissionDraft.action}
                  onChange={(e) =>
                    setPermissionDraft((prev) => ({ ...prev, action: e.target.value }))
                  }
                  disabled={!permissionDraft.service || !permissionDraft.resource}
                >
                  <option value="">select action</option>
                  {(actionOptionsForSelection.length ? actionOptionsForSelection : ACTION_OPTIONS).map((action) => (
                    <option key={action} value={action}>
                      {action}
                    </option>
                  ))}
                </select>
                <Input
                  placeholder="resource type metadata (optional)"
                  value={permissionDraft.resourceType}
                  onChange={(e) =>
                    setPermissionDraft((prev) => ({ ...prev, resourceType: e.target.value }))
                  }
                />
                <Input
                  placeholder="description (optional)"
                  value={permissionDraft.description}
                  onChange={(e) =>
                    setPermissionDraft((prev) => ({ ...prev, description: e.target.value }))
                  }
                />
              </div>
              <p className="text-muted-foreground text-xs">
                Standard permission ID preview:{' '}
                <span className="font-mono">{standardPermissionId || '(fill first 3 fields)'}</span>
              </p>
              <Button type="button" onClick={createPermission}>
                Save permission
              </Button>
              <div className="border-border/40 max-h-40 space-y-2 overflow-auto rounded-md border p-2 text-xs">
                {permissionOptions.map((key) => (
                  <div key={key} className="border-border/40 flex items-center justify-between gap-2 rounded border p-2">
                    <div className="font-mono break-all">{key}</div>
                    <Button variant="ghost" size="sm" onClick={() => deletePermission(key)}>
                      Delete
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <Label>Roles</Label>
              <p className="text-muted-foreground text-xs">
                Role links multiple permission IDs. Select from the existing catalog below.
              </p>
              <p className="text-muted-foreground text-xs">
                Use canonical IDs by default. Legacy IDs can be migrated with the button below.
              </p>
              <p className="text-muted-foreground text-xs">
                Role name format: lowercase only, starts with a letter. Example:{' '}
                <span className="font-mono">alerts.operator</span>.
              </p>
              <Input
                placeholder="role name (e.g. alerts.operator)"
                value={roleDraft.name}
                onChange={(e) => setRoleDraft((prev) => ({ ...prev, name: e.target.value }))}
              />
              <Input
                placeholder="description"
                value={roleDraft.description}
                onChange={(e) => setRoleDraft((prev) => ({ ...prev, description: e.target.value }))}
              />
              <Input
                placeholder="filter permission IDs"
                value={rolePermissionFilter}
                onChange={(e) => setRolePermissionFilter(e.target.value)}
              />
              <div className="border-border/40 max-h-40 space-y-1 overflow-auto rounded-md border p-2 text-xs">
                {filteredPermissionOptions.map((permissionId) => {
                  const checked = roleDraft.permissionIds.includes(permissionId);
                  return (
                    <label
                      key={permissionId}
                      className="hover:bg-muted/40 flex cursor-pointer items-center gap-2 rounded px-2 py-1"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRolePermission(permissionId)}
                      />
                      <span className="font-mono">{permissionId}</span>
                    </label>
                  );
                })}
              </div>
              <p className="text-muted-foreground text-xs">
                Selected permissions: {roleDraft.permissionIds.length}
              </p>
              <Button type="button" onClick={createRole}>
                Save role
              </Button>
              <Button type="button" variant="outline" onClick={migrateLegacyRolePermissions}>
                Migrate legacy role permissions
              </Button>
              <div className="border-border/40 max-h-40 space-y-2 overflow-auto rounded-md border p-2 text-xs">
                {roles.map((role) => (
                  <div key={role.id} className="border-border/40 rounded border p-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold">{role.name}</div>
                        <div className="text-muted-foreground">{role.id}</div>
                      </div>
                      {!role.builtIn && (
                        <Button variant="ghost" size="sm" onClick={() => deleteRole(role.id)}>
                          Delete
                        </Button>
                      )}
                    </div>
                    <div className="mt-1 break-all font-mono">
                      {(role.permissionIds ?? []).join(', ') || 'No permissions'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              <Label>Principal bindings</Label>
              <p className="text-muted-foreground text-xs">
                Binding grants one role to one principal inside a scope. Backend supports only 4
                scopes: <span className="font-mono">global</span>,{' '}
                <span className="font-mono">site</span>, <span className="font-mono">camera</span>,{' '}
                <span className="font-mono">zone</span>.
              </p>
              <div className="grid gap-2 md:grid-cols-2">
                <select
                  className="border-border/60 bg-background rounded-md border p-2 text-sm"
                  value={bindingDraft.principalType}
                  onChange={(e) => {
                    const nextType = e.target.value as 'user' | 'client' | 'device';
                    setUserLookupQuery('');
                    setUserLookupOptions([]);
                    setUserLookupLoading(false);
                    setBindingDraft((prev) => ({
                      ...prev,
                      principalType: nextType,
                      principalId: '',
                    }));
                  }}
                >
                  <option value="user">user</option>
                  <option value="client">client</option>
                  <option value="device">device</option>
                </select>
                {bindingDraft.principalType === 'user' ? (
                  <>
                    <Input
                      className="md:col-span-2"
                      placeholder="search user by email / username / name"
                      value={userLookupQuery}
                      onChange={(e) => {
                        setUserLookupQuery(e.target.value);
                        setBindingDraft((prev) => ({ ...prev, principalId: '' }));
                      }}
                    />
                    <select
                      className="border-border/60 bg-background rounded-md border p-2 text-sm md:col-span-2"
                      value={bindingDraft.principalId}
                      onChange={(e) =>
                        setBindingDraft((prev) => ({ ...prev, principalId: e.target.value }))
                      }
                    >
                      <option value="">select user (stable id auto-filled)</option>
                      {userLookupOptions.map((item) => (
                        <option key={item.sub} value={item.sub}>
                          {formatUserOptionLabel(item)} | sub={item.sub}
                          {item.enabled === false ? ' | disabled' : ''}
                        </option>
                      ))}
                    </select>
                    <Input
                      className="font-mono md:col-span-2"
                      placeholder="selected user id (sub) or paste email/sub manually"
                      value={bindingDraft.principalId}
                      onChange={(e) =>
                        setBindingDraft((prev) => ({ ...prev, principalId: e.target.value }))
                      }
                    />
                  </>
                ) : (
                  <Input
                    placeholder="principal id (client id / device id)"
                    value={bindingDraft.principalId}
                    onChange={(e) =>
                      setBindingDraft((prev) => ({ ...prev, principalId: e.target.value }))
                    }
                  />
                )}
                <select
                  className="border-border/60 bg-background rounded-md border p-2 text-sm"
                  value={bindingDraft.roleId}
                  onChange={(e) => setBindingDraft((prev) => ({ ...prev, roleId: e.target.value }))}
                >
                  <option value="">select role</option>
                  {roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name} ({role.id})
                    </option>
                  ))}
                </select>
                <select
                  className="border-border/60 bg-background rounded-md border p-2 text-sm"
                  value={bindingDraft.scope}
                  onChange={(e) =>
                    setBindingDraft((prev) => ({
                      ...prev,
                      scope: e.target.value as 'global' | 'site' | 'camera' | 'zone',
                    }))
                  }
                >
                  <option value="global">global (all resources)</option>
                  <option value="site">site (one site)</option>
                  <option value="camera">camera (one camera)</option>
                  <option value="zone">zone (one zone)</option>
                </select>
                {bindingDraft.scope !== 'global' && (
                  <Input
                    placeholder={`scope id (${bindingDraft.scope} id required)`}
                    value={bindingDraft.scopeId}
                    onChange={(e) =>
                      setBindingDraft((prev) => ({ ...prev, scopeId: e.target.value }))
                    }
                  />
                )}
                <div className="md:col-span-2">
                  <Textarea
                    rows={3}
                    placeholder='constraints JSON (optional), e.g. {"scope":{"siteIds":["site-1"]}}'
                    value={bindingDraft.constraintsText}
                    onChange={(e) =>
                      setBindingDraft((prev) => ({ ...prev, constraintsText: e.target.value }))
                    }
                  />
                </div>
              </div>
              <p className="text-muted-foreground text-xs">{principalIdHelp}</p>
              {bindingDraft.principalType === 'user' && (
                <p className="text-muted-foreground text-xs">{userLookupHint}</p>
              )}
              {bindingDraft.scope !== 'global' && (
                <p className="text-muted-foreground text-xs">
                  Scope id should be the exact entity id of selected scope type (for example site
                  id, camera id, or zone id).
                </p>
              )}
              <Button type="button" onClick={createBinding}>
                Save binding
              </Button>
              <div className="border-border/40 max-h-48 space-y-2 overflow-auto rounded-md border p-2 text-xs">
                {bindings.map((binding) => (
                  <div key={binding.id} className="border-border/40 rounded border p-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold">
                          {binding.principalType}:{binding.principalId}
                        </div>
                        <div className="text-muted-foreground">
                          role={binding.roleId} | scope={binding.scope}
                          {binding.scopeId ? `:${binding.scopeId}` : ''}
                        </div>
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => deleteBinding(binding.id)}>
                        Delete
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <Label>Session revocation</Label>
              <p className="text-muted-foreground text-xs">
                Provide either <span className="font-mono">sid</span> (revoke session) or{' '}
                <span className="font-mono">jti</span> (revoke token). These come from JWT claims.
                Decode current access token and copy the claim value.
              </p>
              <p className="text-muted-foreground text-xs">
                Most admins can leave this section alone. Use it only for emergency force-logout.
              </p>
              <Input
                placeholder="session sid (optional if jti provided)"
                value={revocationDraft.sid}
                onChange={(e) => setRevocationDraft((prev) => ({ ...prev, sid: e.target.value }))}
              />
              <Input
                placeholder="token jti (optional if sid provided)"
                value={revocationDraft.jti}
                onChange={(e) => setRevocationDraft((prev) => ({ ...prev, jti: e.target.value }))}
              />
              <Input
                placeholder="reason"
                value={revocationDraft.reason}
                onChange={(e) =>
                  setRevocationDraft((prev) => ({ ...prev, reason: e.target.value }))
                }
              />
              <Button type="button" onClick={createRevocation}>
                Revoke session/token
              </Button>
              <div className="border-border/40 max-h-48 space-y-2 overflow-auto rounded-md border p-2 text-xs">
                {revocations.map((row, idx) => (
                  <div
                    key={`${row.sid ?? ''}:${row.jti ?? ''}:${idx}`}
                    className="border-border/40 rounded border p-2"
                  >
                    <div className="break-all font-mono">sid={row.sid ?? '-'}</div>
                    <div className="break-all font-mono">jti={row.jti ?? '-'}</div>
                    <div className="text-muted-foreground">
                      {row.reason ?? 'no reason'} | {row.revokedAt ?? '-'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <Label>Policy audit trail</Label>
            <div className="border-border/40 max-h-56 space-y-2 overflow-auto rounded-md border p-2 text-xs">
              {auditRows.map((row, idx) => (
                <div
                  key={`${row.action}:${row.actorId}:${idx}`}
                  className="border-border/40 rounded border p-2"
                >
                  <div className="font-semibold">{row.action}</div>
                  <div className="text-muted-foreground">
                    actor={row.actorId} | decision={row.decision} | {row.createdAt ?? '-'}
                  </div>
                  {row.reason && <div className="text-muted-foreground">{row.reason}</div>}
                </div>
              ))}
            </div>
            <div>
              <Button type="button" variant="outline" onClick={() => void refresh()}>
                Refresh IAM data
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
