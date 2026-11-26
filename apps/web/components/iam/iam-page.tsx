'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import {
  CheckCircle2,
  Edit2,
  Key,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/hooks/use-toast';
import { useInventoryCameras, useSites, useZonesRegistry } from '@/hooks/use-mock-data';
import {
  formatIamRoleDisplayName,
  formatIamBindingLabel,
  groupUserBindingsByPrincipal,
  listMachineBindings,
} from '@/lib/iam-bindings';
import { invalidateEffectiveAccessAfterIamMutation } from '@/components/providers/effective-access-cache';
import { useEffectiveAccessContext } from '@/components/providers/effective-access-provider';
import { canRevokeIamBindings, hasAccess, hasDirectAccess, IAM_NAV_ACCESS } from '@/lib/access-control';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { authenticatedScope } from '@/lib/authenticated-scope';
import { StaffGroupsPanel } from './staff-groups-panel';
import { staffGroupsApi } from './staff-groups-api';
import {
  buildServiceClientMachinePrincipalOptions,
  normalizeServiceClientCollection,
  type ServiceClientSummary,
} from '@/lib/service-clients';
import { cn } from '@/lib/utils';
import { useLocale, useTranslations } from 'next-intl';
import { CANONICAL_PERMISSION_CATALOG } from '@veyviz/shared';
import { isExplicitOnlyPermission } from '@veyviz/shared/dist/domain/explicit-permission-policy';

type Permission = {
  key: string;
  service?: string;
  resource?: string;
  action?: string;
  description?: string;
};
type Role = {
  id: string;
  name: string;
  description?: string;
  builtIn?: boolean;
  permissionIds?: string[];
  explicitPermissionIds?: string[];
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
type Revocation = { sid?: string; jti?: string; reason?: string; revokedAt?: string };
type AuditRow = {
  action: string;
  decision: 'allow' | 'deny';
  actorId: string;
  reason?: string;
  createdAt?: string;
};
type UserPrincipal = {
  id: string;
  sub: string;
  email?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  enabled?: boolean;
};
type UserSessionRow = {
  id: string;
  ipAddress?: string;
  start?: string;
  lastAccess?: string;
  clients?: string[];
};
type TabId = 'users' | 'roles' | 'sessionSecurity' | 'staffGroups';
type BindingScope = 'global' | 'site' | 'camera' | 'zone';
type MachinePrincipalType = 'client' | 'device';

const PERMISSION_CATALOG: Record<
  string,
  Record<string, readonly string[]>
> = CANONICAL_PERMISSION_CATALOG;

const SERVICE_OPTIONS = Object.keys(PERMISSION_CATALOG);
const MACHINE_SCOPE_TOKENS = {
  camera: 'scope=camera',
  site: 'scope=site',
  global: 'scope=global',
} as const;

function cameraScopeIdentifiers(camera: { id?: string; cameraId?: string }) {
  return new Set(
    [camera.id, camera.cameraId]
      .map((value) => value?.trim())
      .filter((value): value is string => Boolean(value)),
  );
}

function cameraScopeMatches(camera: { id?: string; cameraId?: string }, scopeId?: string) {
  const normalizedScopeId = scopeId?.trim();
  return Boolean(normalizedScopeId && cameraScopeIdentifiers(camera).has(normalizedScopeId));
}

const asArray = <T,>(value: unknown): T[] => {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === 'object' && Array.isArray((value as { data?: unknown }).data)) {
    return (value as { data: T[] }).data;
  }
  return [];
};

async function readJson<T>(url: string, init?: RequestInit, scope?: string): Promise<T> {
  const options = { cache: 'no-store' as const, ...init };
  const response = scope ? await authenticatedFetch(scope, url, options) : await fetch(url, options);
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
        // keep raw detail
      }
    }
    throw new Error(detail || `Request failed (${response.status})`);
  }
  return (await response.json()) as T;
}

type IamPageProps = {
  /** Set only by the deployment boundary after the matching Gateway and owner are enabled. */
  staffGroupsDeployment?: { enabled: boolean; tenantId: string; allowManagement?: boolean };
  staffGroupsOnly?: boolean;
};

function StaffGroupsTabLabel() {
  return <span>{useLocale().startsWith('ar') ? 'مجموعات الموظفين' : 'Staff Groups'}</span>;
}

export function IamPage({ staffGroupsDeployment, staffGroupsOnly = false }: IamPageProps = {}) {
  const rtl = useLocale().startsWith('ar');
  const t = useTranslations('iam');
  const tServiceClients = useTranslations('settings.serviceClients');
  const { data: session, status } = useSession();
  const { access, scope: accessScope, loading: accessLoading, error: accessError } = useEffectiveAccessContext();
  const { cameras: inventoryCameras } = useInventoryCameras();
  const { sites } = useSites();
  const { zones } = useZonesRegistry();
  const [activeTab, setActiveTab] = useState<TabId>(staffGroupsOnly ? 'staffGroups' : 'users');
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [groupsPreloadedFor, setGroupsPreloadedFor] = useState<string | null>(null);
  const preloadRun = useRef(0);

  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [bindings, setBindings] = useState<Binding[]>([]);
  const [revocations, setRevocations] = useState<Revocation[]>([]);
  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);
  const [users, setUsers] = useState<UserPrincipal[]>([]);
  const [serviceClients, setServiceClients] = useState<ServiceClientSummary[]>([]);
  const [sessionTargetUserId, setSessionTargetUserId] = useState('');
  const [sessionRows, setSessionRows] = useState<UserSessionRow[]>([]);
  // A toast disappears; the emptied session table does not. Without this the administrator is
  // left reading "no active sessions" for a lookup that never answered.
  const [sessionLookupFailed, setSessionLookupFailed] = useState(false);
  const [sessionManagementBusy, setSessionManagementBusy] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [selectedUserSub, setSelectedUserSub] = useState('');
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [selectedScope, setSelectedScope] = useState<BindingScope>('global');
  const [selectedScopeId, setSelectedScopeId] = useState('');
  const [selectedCameraScopeIds, setSelectedCameraScopeIds] = useState<string[]>([]);

  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false);
  const roleModalTriggerRef = useRef<HTMLButtonElement | null>(null);
  const roleModalWasOpenRef = useRef(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [roleName, setRoleName] = useState('');
  const isRoleNameValid = /^[a-z][a-z0-9._-]{2,63}$/.test(roleName.trim());
  const [roleDescription, setRoleDescription] = useState('');
  const [rolePermissionIds, setRolePermissionIds] = useState<string[]>([]);
  const [permissionFilter, setPermissionFilter] = useState('');

  useEffect(() => {
    if (isRoleModalOpen) {
      roleModalWasOpenRef.current = true;
    } else if (!loading && roleModalWasOpenRef.current) {
      roleModalTriggerRef.current?.focus();
      roleModalWasOpenRef.current = false;
    }
  }, [isRoleModalOpen, loading]);

  const [permissionDraft, setPermissionDraft] = useState({ service: '', resource: '', action: '' });
  const [revocationMode, setRevocationMode] = useState<'sid' | 'jti'>('sid');
  const [revocationSid, setRevocationSid] = useState('');
  const [revocationJti, setRevocationJti] = useState('');
  const [revocationReason, setRevocationReason] = useState('');
  const [machinePrincipalType, setMachinePrincipalType] = useState<MachinePrincipalType>('client');
  const [machinePrincipalId, setMachinePrincipalId] = useState('');
  const [machineRoleId, setMachineRoleId] = useState('');
  const [machineScope, setMachineScope] = useState<BindingScope>('camera');
  const [machineScopeId, setMachineScopeId] = useState('');
  const [machineConstraintsText, setMachineConstraintsText] = useState('');
  const [machineCameraSearch, setMachineCameraSearch] = useState('');
  const canRevokeBindings = canRevokeIamBindings(access, session?.roles);
  const canAccessIam = hasAccess(access, IAM_NAV_ACCESS);
  const canReadUsers = canAccessIam && hasAccess(access, { any: ['iam.bindings.read'] });
  const canReadRoles = canAccessIam && hasAccess(access, { any: ['iam.roles.read', 'iam.permissions.read'] });
  const canReadSecurity = canAccessIam && hasAccess(access, { any: ['iam.revocations.read', 'iam.audit.read'] });
  const tenantId = session?.tenant?.trim();
  const configuredGroupsScope = staffGroupsDeployment?.enabled === true && staffGroupsDeployment.tenantId === tenantId
    ? authenticatedScope(session, status) : null;
  const canReadStaffGroups = Boolean(configuredGroupsScope && accessScope && !accessLoading && !accessError &&
    access?.tenant?.realm === tenantId && access?.principalType === 'user' &&
    access.principalIds.includes(session?.subject?.trim() ?? '') && canAccessIam &&
    hasDirectAccess(access, { all: ['iam.bindings.read'] }));
  const canWriteStaffGroups = canReadStaffGroups && (!staffGroupsOnly || staffGroupsDeployment?.allowManagement === true) &&
    hasDirectAccess(access, { all: ['iam.roles.write'] });
  const groupsAuthority = canReadStaffGroups ? JSON.stringify([configuredGroupsScope, accessScope,
    [...(access?.permissions ?? [])].sort(), [...(access?.scopedPermissions ?? [])].sort(), [...(access?.roles ?? [])].sort()]) : null;
  const currentGroupsAuthority = useRef(groupsAuthority);
  currentGroupsAuthority.current = groupsAuthority;

  useEffect(() => {
    if (staffGroupsOnly || (activeTab === 'users' && canReadUsers) ||
      (activeTab === 'roles' && canReadRoles) ||
      (activeTab === 'sessionSecurity' && canReadSecurity) ||
      (activeTab === 'staffGroups' && (canReadStaffGroups || (configuredGroupsScope && accessLoading)))) return;
    setActiveTab(canReadUsers ? 'users' : canReadRoles ? 'roles' : 'sessionSecurity');
  }, [activeTab, canReadUsers, canReadRoles, canReadSecurity, canReadStaffGroups, configuredGroupsScope, accessLoading, staffGroupsOnly]);

  const readApiJson = useCallback(
    <T,>(url: string, init?: RequestInit): Promise<T> => {
      return readJson<T>(url, init, configuredGroupsScope ?? undefined).catch((error) => {
        if (error instanceof Error && /^Request failed \(\d+\)$/.test(error.message)) {
          const status = Number(error.message.match(/\d+/)?.[0] ?? 0);
          throw new Error(t('errors.requestFailed', { status }));
        }
        throw error;
      });
    },
    [t, configuredGroupsScope],
  );

  const scopeLabel = useCallback((scope: BindingScope) => t(`scopes.${scope}`), [t]);

  const machinePrincipalTypeLabel = useCallback(
    (type: MachinePrincipalType) => t(`machineBindings.principalTypes.${type}`),
    [t],
  );

  const loadAll = useCallback(async () => {
    const run = ++preloadRun.current;
    const isCurrent = () => preloadRun.current === run && currentGroupsAuthority.current === groupsAuthority;
    setLoading(true);
    setErrorMessage(null);
    try {
      // One descriptor per section, so a section cannot be added without a name to report when
      // it fails. A failed section is also emptied rather than left showing rows from the last
      // good load: a stale revocation or audit list is exactly what an administrator must never
      // mistake for the current state, and the notice below says the emptiness is not a result.
      const sections = [
        {
          key: 'permissions',
          permission: 'iam.permissions.read',
          load: () => readApiJson<unknown>('/web-api/iam/permissions'),
          apply: (value: unknown) => setPermissions(asArray<Permission>(value)),
        },
        {
          key: 'roles',
          permission: 'iam.roles.read',
          load: () => readApiJson<unknown>('/web-api/iam/roles'),
          apply: (value: unknown) => setRoles(asArray<Role>(value)),
        },
        {
          key: 'bindings',
          permission: 'iam.bindings.read',
          load: () => readApiJson<unknown>('/web-api/iam/bindings'),
          apply: (value: unknown) => setBindings(asArray<Binding>(value)),
        },
        {
          key: 'revocations',
          permission: 'iam.revocations.read',
          load: () => readApiJson<unknown>('/web-api/iam/revocations'),
          apply: (value: unknown) => setRevocations(asArray<Revocation>(value)),
        },
        {
          key: 'audit',
          permission: 'iam.audit.read',
          load: () => readApiJson<unknown>('/web-api/iam/audit?limit=200'),
          apply: (value: unknown) => setAuditRows(asArray<AuditRow>(value)),
        },
        {
          key: 'users',
          permission: 'iam.bindings.read',
          load: () => readApiJson<unknown>('/web-api/iam/principals/users?limit=200'),
          apply: (value: unknown) => setUsers(asArray<UserPrincipal>(value)),
        },
        {
          key: 'serviceClients',
          permission: 'iam.bindings.read',
          load: () => readApiJson<unknown>('/web-api/service-clients/principal-options'),
          apply: (value: unknown) => setServiceClients(normalizeServiceClientCollection(value)),
        },
      ] as const;

      const authorizedSections = sections.filter((section) => {
        if (staffGroupsOnly && !['roles', 'bindings', 'users'].includes(section.key)) return false;
        const allowed = canAccessIam && (!staffGroupsOnly || canReadStaffGroups) && hasAccess(access, { any: [section.permission] });
        if (!allowed) section.apply(undefined);
        return allowed;
      });
      const results = await Promise.allSettled(authorizedSections.map((section) => section.load()));
      if (!isCurrent()) return;
      const failedSections: string[] = [];
      results.forEach((result, index) => {
        const section = authorizedSections[index];
        section.apply(result.status === 'fulfilled' ? result.value : undefined);
        if (result.status === 'rejected') {
          failedSections.push(t(`page.sections.${section.key}`));
        }
      });
      setGroupsPreloadedFor(groupsAuthority);
      if (failedSections.length > 0) {
        setErrorMessage(t('page.errors.sectionsFailed', { sections: failedSections.join(', ') }));
      }
    } catch {
      if (isCurrent()) setErrorMessage(t('page.errors.loadFailed'));
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [access, canAccessIam, readApiJson, t, groupsAuthority, staffGroupsOnly, canReadStaffGroups]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const roleNameById = useMemo(() => {
    const map = new Map<string, string>();
    roles.forEach((role) =>
      map.set(
        role.id,
        formatIamRoleDisplayName(role, (key) => t(key as never)),
      ),
    );
    return map;
  }, [roles, t]);

  const bindingLabelOptions = useMemo(
    () => ({
      roleNameById,
      scopeLabel,
      missingScopeId: t('machineBindings.missingScopeId'),
    }),
    [roleNameById, scopeLabel, t],
  );

  const formatBindingLabel = useCallback(
    (binding: Binding): string => formatIamBindingLabel(binding, bindingLabelOptions),
    [bindingLabelOptions],
  );

  const recommendedMachineRoleId = useMemo(
    () => roles.find((role) => role.id === 'machine.live.reader')?.id ?? '',
    [roles],
  );

  const siteNameById = useMemo(() => {
    const map = new Map<string, string>();
    sites.forEach((site) => {
      if (site.id?.trim()) {
        map.set(site.id.trim(), site.name?.trim() || site.id.trim());
      }
    });
    inventoryCameras.forEach((camera) => {
      const siteId = camera.site?.trim();
      if (siteId && !map.has(siteId)) {
        map.set(siteId, siteId);
      }
    });
    return map;
  }, [inventoryCameras, sites]);

  const siteOptions = useMemo(
    () =>
      Array.from(siteNameById.entries())
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [siteNameById],
  );

  const zoneOptions = useMemo(() => {
    const map = new Map<string, string>();
    zones.forEach((zone) => {
      const id = zone.id?.trim();
      if (id) {
        map.set(id, zone.name?.trim() || id);
      }
    });
    inventoryCameras.forEach((camera) => {
      const id = camera.zoneId?.trim();
      if (id && !map.has(id)) {
        map.set(id, camera.zoneLabel?.trim() || id);
      }
    });
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [inventoryCameras, zones]);

  const userCameraOptions = useMemo(
    () =>
      inventoryCameras
        .filter((camera) => camera.id?.trim())
        .sort((a, b) => {
          const siteCompare = (siteNameById.get(a.site) ?? a.site).localeCompare(
            siteNameById.get(b.site) ?? b.site,
          );
          if (siteCompare !== 0) return siteCompare;
          return (a.name || a.cameraId || a.id).localeCompare(b.name || b.cameraId || b.id);
        }),
    [inventoryCameras, siteNameById],
  );

  const machineBindings = useMemo(() => listMachineBindings(bindings), [bindings]);

  const serviceClientMachineOptions = useMemo(
    () =>
      buildServiceClientMachinePrincipalOptions(serviceClients, (key) =>
        tServiceClients(key as never),
      ),
    [serviceClients, tServiceClients],
  );

  const filteredMachineCameras = useMemo(() => {
    const query = machineCameraSearch.trim().toLowerCase();
    const rows = inventoryCameras
      .filter((camera) => {
        if (!query) return true;
        const haystack = [
          camera.name,
          camera.id,
          camera.cameraId,
          camera.agentId,
          camera.site,
          siteNameById.get(camera.site) ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(query);
      })
      .sort((a, b) => {
        const siteCompare = (siteNameById.get(a.site) ?? a.site).localeCompare(
          siteNameById.get(b.site) ?? b.site,
        );
        if (siteCompare !== 0) return siteCompare;
        const agentCompare = a.agentId.localeCompare(b.agentId);
        if (agentCompare !== 0) return agentCompare;
        return a.name.localeCompare(b.name);
      });
    return rows.slice(0, 50);
  }, [inventoryCameras, machineCameraSearch, siteNameById]);

  const machineScopeIdTrimmed = machineScopeId.trim();
  const machineCameraAliasMatches = useMemo(() => {
    if (machineScope !== 'camera' || !machineScopeIdTrimmed) return [];
    return inventoryCameras.filter((camera) => camera.cameraId.trim() === machineScopeIdTrimmed);
  }, [inventoryCameras, machineScope, machineScopeIdTrimmed]);

  const machineExactCameraMatch = useMemo(() => {
    if (machineScope !== 'camera' || !machineScopeIdTrimmed) return undefined;
    return inventoryCameras.find((camera) => camera.id.trim() === machineScopeIdTrimmed);
  }, [inventoryCameras, machineScope, machineScopeIdTrimmed]);

  const machineCameraAliasWarning = useMemo(() => {
    if (
      machinePrincipalType !== 'client' ||
      machineScope !== 'camera' ||
      !machineScopeIdTrimmed ||
      machineExactCameraMatch
    ) {
      return null;
    }
    if (machineCameraAliasMatches.length === 1) {
      const camera = machineCameraAliasMatches[0];
      return t('machineBindings.aliasWarning.single', {
        alias: camera.cameraId,
        id: camera.id,
      });
    }
    if (machineCameraAliasMatches.length > 1) {
      const suggestedIds = machineCameraAliasMatches
        .map((camera) => camera.id)
        .sort((a, b) => a.localeCompare(b))
        .join(', ');
      return t('machineBindings.aliasWarning.multiple', {
        alias: machineScopeIdTrimmed,
        suggestedIds,
      });
    }
    return null;
  }, [
    machineCameraAliasMatches,
    machineExactCameraMatch,
    machinePrincipalType,
    machineScope,
    machineScopeIdTrimmed,
    t,
  ]);

  const userBindingsBySub = useMemo(
    () => groupUserBindingsByPrincipal(bindings, bindingLabelOptions),
    [bindingLabelOptions, bindings],
  );

  const existingSelectedUserCameraScopeIds = useMemo(() => {
    const principalId = selectedUserSub.trim();
    const roleId = selectedRoleId.trim();
    if (!principalId || !roleId) return [];
    return bindings
      .filter(
        (binding) =>
          binding.principalType === 'user' &&
          binding.principalId === principalId &&
          binding.roleId === roleId &&
          binding.scope === 'camera' &&
          Boolean(binding.scopeId?.trim()),
      )
      .map((binding) => binding.scopeId?.trim())
      .filter((value): value is string => Boolean(value));
  }, [bindings, selectedRoleId, selectedUserSub]);

  const cameraAlreadyAssigned = useCallback(
    (camera: { id?: string; cameraId?: string }) =>
      existingSelectedUserCameraScopeIds.some((scopeId) => cameraScopeMatches(camera, scopeId)),
    [existingSelectedUserCameraScopeIds],
  );

  useEffect(() => {
    if (!machineRoleId && recommendedMachineRoleId) {
      setMachineRoleId(recommendedMachineRoleId);
    }
  }, [machineRoleId, recommendedMachineRoleId]);

  const filteredUsers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return users;
    return users.filter((user) => {
      const fullName = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim().toLowerCase();
      const identity = (user.email ?? user.username ?? user.sub).toLowerCase();
      const roleText = (userBindingsBySub.get(user.sub) ?? [])
        .map((binding) => binding.label)
        .join(' ')
        .toLowerCase();
      return fullName.includes(query) || identity.includes(query) || roleText.includes(query);
    });
  }, [searchQuery, userBindingsBySub, users]);

  const permissionOptions = useMemo(
    () =>
      permissions
        .map((p) => p.key)
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b)),
    [permissions],
  );
  const filteredPermissionOptions = useMemo(() => {
    const query = permissionFilter.trim().toLowerCase();
    if (!query) return permissionOptions;
    return permissionOptions.filter((key) => key.toLowerCase().includes(query));
  }, [permissionFilter, permissionOptions]);

  const resourceOptions = useMemo(() => {
    const service = permissionDraft.service.trim().toLowerCase();
    return service ? Object.keys(PERMISSION_CATALOG[service] ?? {}) : [];
  }, [permissionDraft.service]);

  const actionOptions = useMemo(() => {
    const service = permissionDraft.service.trim().toLowerCase();
    const resource = permissionDraft.resource.trim().toLowerCase();
    return service && resource ? [...(PERMISSION_CATALOG[service]?.[resource] ?? [])] : [];
  }, [permissionDraft.resource, permissionDraft.service]);

  const permissionPreview = useMemo(() => {
    const service = permissionDraft.service.trim().toLowerCase();
    const resource = permissionDraft.resource.trim().toLowerCase();
    const action = permissionDraft.action.trim().toLowerCase();
    return service && resource && action ? `${service}.${resource}.${action}` : '';
  }, [permissionDraft]);

  const resetAssignBindingDraft = useCallback(() => {
    setSelectedRoleId('');
    setSelectedScope('global');
    setSelectedScopeId('');
    setSelectedCameraScopeIds([]);
  }, []);

  const resetMachineBindingDraft = useCallback(() => {
    setMachinePrincipalType('client');
    setMachinePrincipalId('');
    setMachineRoleId(recommendedMachineRoleId);
    setMachineScope('camera');
    setMachineScopeId('');
    setMachineConstraintsText('');
    setMachineCameraSearch('');
  }, [recommendedMachineRoleId]);

  const openAssignRoleModal = useCallback(
    (userSub?: string) => {
      setSelectedUserSub(userSub ?? '');
      resetAssignBindingDraft();
      setIsAssignModalOpen(true);
    },
    [resetAssignBindingDraft],
  );

  const saveRole = async () => {
    if (!isRoleNameValid) {
      toast({
        title: t('toasts.invalidRoleName'),
        description: t('roleDialog.nameHint'),
        variant: 'destructive',
      });
      return;
    }
    if (editingRole?.builtIn) {
      toast({
        title: t('toasts.builtInRoleReadOnly'),
        description: t('toasts.builtInRoleReadOnlyDescription'),
        variant: 'destructive',
      });
      return;
    }
    if (!rolePermissionIds.length) {
      toast({ title: t('toasts.selectAtLeastOnePermission'), variant: 'destructive' });
      return;
    }
    try {
      const saved = await readApiJson<Role>('/web-api/iam/roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingRole?.id,
          name: roleName.trim(),
          description: roleDescription.trim() || undefined,
          permissionIds: rolePermissionIds,
          status: 'active',
        }),
      });
      invalidateEffectiveAccessAfterIamMutation();
      const unconfirmed = rtl
        ? 'تعذر تأكيد حفظ الدور. حدّث قائمة الأدوار وتحقق من الأذونات قبل الحفظ مجددًا.'
        : 'Role save could not be confirmed. Refresh Roles and check its permissions before saving again.';
      const matchesDraft = (role: Role | null | undefined) => {
        const permissions = role?.permissionIds;
        return typeof role?.id === 'string' && Boolean(role.id.trim()) &&
          role.name === roleName.trim() && (!editingRole || role.id === editingRole.id) &&
          Array.isArray(permissions) && permissions.length === rolePermissionIds.length &&
          rolePermissionIds.every(permission => permissions.includes(permission));
      };
      if (!matchesDraft(saved)) throw new Error(unconfirmed);
      const listed = await readApiJson<unknown>('/web-api/iam/roles').catch(() => { throw new Error(unconfirmed); });
      if (!matchesDraft(asArray<Role>(listed).find(role => role?.id === saved.id))) throw new Error(unconfirmed);
      toast({ title: editingRole ? t('toasts.roleUpdated') : t('toasts.roleCreated') });
      setIsRoleModalOpen(false);
      await loadAll();
    } catch (error) {
      toast({
        title: t('toasts.roleSaveFailed'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    }
  };

  const saveUserBinding = async () => {
    const principalId = selectedUserSub.trim();
    const roleId = selectedRoleId.trim();
    const scopeId = selectedScopeId.trim();
    const selectedCameraScopeIdsTrimmed = selectedCameraScopeIds
      .map((id) => id.trim())
      .filter(Boolean);
    const cameraScopeIds = userCameraOptions.length
      ? selectedCameraScopeIdsTrimmed
      : scopeId
        ? [scopeId]
        : [];
    const cameraScopeIdsToCreate =
      selectedScope === 'camera' && userCameraOptions.length
        ? cameraScopeIds.filter((cameraScopeId) => {
            const camera = userCameraOptions.find((item) =>
              cameraScopeMatches(item, cameraScopeId),
            );
            return !camera || !cameraAlreadyAssigned(camera);
          })
        : cameraScopeIds;

    if (!principalId || !roleId) {
      toast({ title: t('toasts.userAndRoleRequired'), variant: 'destructive' });
      return;
    }
    if (selectedScope === 'camera' && !cameraScopeIdsToCreate.length) {
      toast({
        title: t('toasts.scopeIdRequired'),
        description: t('toasts.scopeIdRequiredDescription', {
          scope: scopeLabel(selectedScope),
        }),
        variant: 'destructive',
      });
      return;
    }
    if (selectedScope !== 'global' && selectedScope !== 'camera' && !scopeId) {
      toast({
        title: t('toasts.scopeIdRequired'),
        description: t('toasts.scopeIdRequiredDescription', {
          scope: scopeLabel(selectedScope),
        }),
        variant: 'destructive',
      });
      return;
    }

    try {
      const bindingDrafts =
        selectedScope === 'camera'
          ? cameraScopeIdsToCreate.map((cameraScopeId) => ({
              scope: 'camera' as const,
              scopeId: cameraScopeId,
            }))
          : [
              {
                scope: selectedScope,
                scopeId: selectedScope === 'global' ? undefined : scopeId,
              },
            ];

      for (const bindingDraft of bindingDrafts) {
        await readApiJson('/web-api/iam/bindings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            principalType: 'user',
            principalId,
            roleId,
            scope: bindingDraft.scope,
            scopeId: bindingDraft.scopeId,
          }),
        });
      }
      invalidateEffectiveAccessAfterIamMutation();
      toast({ title: t('toasts.userRoleAssigned') });
      setIsAssignModalOpen(false);
      setSelectedUserSub('');
      resetAssignBindingDraft();
      await loadAll();
    } catch (error) {
      toast({
        title: t('toasts.roleAssignmentFailed'),
        variant: 'destructive',
      });
    }
  };

  const deleteRole = async (roleId: string) => {
    try {
      await readApiJson(`/web-api/iam/roles/${encodeURIComponent(roleId)}`, {
        method: 'DELETE',
      });
      invalidateEffectiveAccessAfterIamMutation();
      toast({ title: t('toasts.roleRemoved') });
      await loadAll();
    } catch {
      toast({ title: t('toasts.roleDeleteFailed'), variant: 'destructive' });
    }
  };

  const savePermission = async () => {
    if (!permissionPreview) return;
    try {
      await readApiJson('/web-api/iam/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: permissionPreview,
          service: permissionDraft.service,
          resource: permissionDraft.resource,
          action: permissionDraft.action,
        }),
      });
      invalidateEffectiveAccessAfterIamMutation();
      toast({ title: t('toasts.permissionSaved') });
      setPermissionDraft({ service: '', resource: '', action: '' });
      await loadAll();
    } catch (error) {
      toast({
        title: t('toasts.permissionSaveFailed'),
        variant: 'destructive',
      });
    }
  };

  const deletePermission = async (key: string) => {
    try {
      await readApiJson(`/web-api/iam/permissions/${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
      invalidateEffectiveAccessAfterIamMutation();
      toast({ title: t('toasts.permissionRemoved') });
      await loadAll();
    } catch {
      toast({ title: t('toasts.permissionDeleteFailed'), variant: 'destructive' });
    }
  };

  const deleteBinding = async (bindingId?: string) => {
    const normalizedBindingId = bindingId?.trim();
    if (!normalizedBindingId) {
      toast({ title: t('toasts.bindingDeleteFailed'), variant: 'destructive' });
      return;
    }
    try {
      await readApiJson(`/web-api/iam/bindings/${encodeURIComponent(normalizedBindingId)}`, {
        method: 'DELETE',
      });
      invalidateEffectiveAccessAfterIamMutation();
      toast({ title: t('toasts.bindingRemoved') });
      await loadAll();
    } catch (error) {
      toast({
        title: t('toasts.bindingDeleteFailed'),
        variant: 'destructive',
      });
    }
  };

  const saveMachineBinding = async () => {
    const principalId = machinePrincipalId.trim();
    const roleId = machineRoleId.trim();
    const scopeId = machineScopeId.trim();

    if (!principalId || !roleId) {
      toast({
        title: t('toasts.principalAndRoleRequired'),
        variant: 'destructive',
      });
      return;
    }
    if (machineScope !== 'global' && !scopeId) {
      toast({
        title: t('toasts.scopeIdRequired'),
        description: t('toasts.scopeIdRequiredDescription', {
          scope: scopeLabel(machineScope),
        }),
        variant: 'destructive',
      });
      return;
    }

    let constraints: Record<string, unknown> | undefined;
    const constraintsText = machineConstraintsText.trim();
    if (constraintsText) {
      try {
        const parsed = JSON.parse(constraintsText) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Constraints must be a JSON object');
        }
        constraints = parsed as Record<string, unknown>;
      } catch {
        toast({
          title: t('toasts.invalidConstraintsJson'),
          description: t('toasts.invalidConstraintsJsonOptionalDescription'),
          variant: 'destructive',
        });
        return;
      }
    }

    try {
      await readApiJson('/web-api/iam/bindings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          principalType: machinePrincipalType,
          principalId,
          roleId,
          scope: machineScope,
          scopeId: machineScope === 'global' ? undefined : scopeId,
          constraints,
        }),
      });
      invalidateEffectiveAccessAfterIamMutation();
      toast({ title: t('toasts.machineBindingSaved') });
      resetMachineBindingDraft();
      await loadAll();
    } catch (error) {
      toast({
        title: t('toasts.machineBindingFailed'),
        variant: 'destructive',
      });
    }
  };

  const applyRevocation = async () => {
    const sid = revocationMode === 'sid' ? revocationSid.trim() : '';
    const jti = revocationMode === 'jti' ? revocationJti.trim() : '';
    if (!sid && !jti) return;
    try {
      await readApiJson('/web-api/iam/revocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sid: sid || undefined,
          jti: jti || undefined,
          reason: revocationReason.trim() || undefined,
        }),
      });
      toast({ title: t('toasts.revocationApplied') });
      setRevocationSid('');
      setRevocationJti('');
      setRevocationReason('');
      await loadAll();
    } catch {
      toast({ title: t('toasts.revocationFailed'), variant: 'destructive' });
    }
  };

  const loadSelectedUserSessions = useCallback(
    async (userId = sessionTargetUserId) => {
      const normalizedUserId = userId.trim();
      if (!normalizedUserId) {
        setSessionRows([]);
        setSessionLookupFailed(false);
        return;
      }
      // Drop the previous user's rows and error before asking about this one, so the panel never
      // shows one person's sessions — or one person's failure — under another person's name.
      setSessionRows([]);
      setSessionLookupFailed(false);
      try {
        setSessionManagementBusy(true);
        const response = await readApiJson<{
          data?: UserSessionRow[];
          degraded?: boolean;
          reason?: string;
        }>(`/web-api/iam/principals/users/${encodeURIComponent(normalizedUserId)}/sessions`);
        if (response.degraded) {
          throw new Error(response.reason ?? t('errors.sessionLookupDegraded'));
        }
        setSessionRows(asArray<UserSessionRow>(response));
        setSessionLookupFailed(false);
      } catch (error) {
        setSessionRows([]);
        setSessionLookupFailed(true);
        toast({
          title: t('toasts.loadUserSessionsFailed'),
          variant: 'destructive',
        });
      } finally {
        setSessionManagementBusy(false);
      }
    },
    [readApiJson, sessionTargetUserId, t],
  );

  const logoutSelectedUserSessions = async () => {
    const normalizedUserId = sessionTargetUserId.trim();
    if (!normalizedUserId) return;
    try {
      setSessionManagementBusy(true);
      const response = await readApiJson<{
        success?: boolean;
        degraded?: boolean;
        reason?: string;
      }>(`/web-api/iam/principals/users/${encodeURIComponent(normalizedUserId)}/sessions/logout`, {
        method: 'POST',
      });
      if (response.degraded || !response.success) {
        throw new Error(response.reason ?? t('errors.sessionLogoutDegraded'));
      }
      toast({ title: t('toasts.userSessionsTerminated') });
      await loadSelectedUserSessions(normalizedUserId);
      await loadAll();
    } catch (error) {
      toast({
        title: t('toasts.terminateUserSessionsFailed'),
        variant: 'destructive',
      });
    } finally {
      setSessionManagementBusy(false);
    }
  };

  const logoutAllSessions = async () => {
    try {
      setSessionManagementBusy(true);
      const response = await readApiJson<{
        success?: boolean;
        degraded?: boolean;
        reason?: string;
      }>('/web-api/iam/sessions/logout-all', {
        method: 'POST',
      });
      if (response.degraded || !response.success) {
        throw new Error(response.reason ?? t('errors.globalSessionLogoutDegraded'));
      }
      toast({ title: t('toasts.allSessionsTerminated') });
      if (sessionTargetUserId.trim()) {
        await loadSelectedUserSessions(sessionTargetUserId);
      }
      await loadAll();
    } catch (error) {
      toast({
        title: t('toasts.terminateAllSessionsFailed'),
        variant: 'destructive',
      });
    } finally {
      setSessionManagementBusy(false);
    }
  };

  const disableUserAccount = async (userId: string) => {
    if (!userId.trim()) return;
    try {
      setSessionManagementBusy(true);
      const response = await readApiJson<{
        success?: boolean;
        degraded?: boolean;
        reason?: string;
      }>(`/web-api/iam/principals/users/${encodeURIComponent(userId)}/disable`, {
        method: 'POST',
      });
      if (response.degraded || !response.success) {
        throw new Error(response.reason ?? t('errors.userDisableDegraded'));
      }
      toast({ title: t('toasts.userDisabledAndSessionsTerminated') });
      if (sessionTargetUserId.trim() === userId.trim()) {
        await loadSelectedUserSessions(userId);
      }
      await loadAll();
    } catch (error) {
      toast({
        title: t('toasts.disableUserFailed'),
        variant: 'destructive',
      });
    } finally {
      setSessionManagementBusy(false);
    }
  };

  const deleteUserAccount = async (userId: string) => {
    if (!userId.trim()) return;
    try {
      setSessionManagementBusy(true);
      const response = await readApiJson<{
        success?: boolean;
        degraded?: boolean;
        reason?: string;
      }>(`/web-api/iam/principals/users/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
      });
      if (response.degraded || !response.success) {
        throw new Error(response.reason ?? t('errors.userDeleteDegraded'));
      }
      toast({ title: t('toasts.userDeletedAndSessionsTerminated') });
      if (sessionTargetUserId.trim() === userId.trim()) {
        setSessionTargetUserId('');
        setSessionRows([]);
      }
      await loadAll();
    } catch (error) {
      toast({
        title: t('toasts.deleteUserFailed'),
        variant: 'destructive',
      });
    } finally {
      setSessionManagementBusy(false);
    }
  };

  const roleUserCount = useMemo(() => {
    const counts = new Map<string, number>();
    bindings.forEach((binding) => {
      if (binding.principalType !== 'user') return;
      counts.set(binding.roleId, (counts.get(binding.roleId) ?? 0) + 1);
    });
    return counts;
  }, [bindings]);

  const staffGroupsPanel = activeTab === 'staffGroups' && groupsAuthority && groupsPreloadedFor === groupsAuthority && configuredGroupsScope && tenantId && accessScope && (
    <StaffGroupsPanel
      tenantId={tenantId}
      authorityKey={groupsAuthority}
      canRead
      canWrite={canWriteStaffGroups}
      ticketingPane={staffGroupsOnly}
      users={users.filter(user => user.sub && user.id === user.sub).map(user => ({
        id: user.sub,
        label: [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.username || user.email || user.sub,
        enabled: user.enabled,
        roleLabels: [...new Set(bindings.filter(binding => binding.principalType === 'user' && binding.principalId === user.sub)
          .map(binding => roleNameById.get(binding.roleId)).filter((label): label is string => Boolean(label)))],
      }))}
      sites={siteOptions.map(site => ({ id: site.id, label: site.name }))}
      areas={[]}
      cameras={inventoryCameras.filter(camera => camera.id && camera.site && camera.permitted !== false)
        .map(camera => ({ id: camera.id, label: camera.name || camera.id, siteId: camera.site }))}
      {...staffGroupsApi(configuredGroupsScope, tenantId, accessScope)}
    />
  );

  if (staffGroupsOnly) {
    const title = rtl ? 'مجموعات الموظفين وجاهزية الاستجابة' : 'IAM Staff Groups & Readiness';
    if (status === 'loading' || accessLoading || (canReadStaffGroups && loading)) {
      return <p role="status">{rtl ? 'جارٍ تحميل مجموعات الموظفين…' : 'Loading staff groups…'}</p>;
    }
    if (!canReadStaffGroups) {
      return <p role="alert">{rtl ? 'الوصول إلى مجموعات الموظفين غير متاح.' : 'Staff groups access is unavailable.'}</p>;
    }
    return <div className="mx-auto w-full max-w-[1600px] space-y-5 p-4 lg:p-6">
      <h1 className="truncate text-lg font-bold text-foreground">{title}</h1>
      {errorMessage && <p role="status" className="text-muted-foreground text-sm">{errorMessage}</p>}
      {staffGroupsPanel || <p role="status">{rtl ? 'جارٍ تحميل مجموعات الموظفين…' : 'Loading staff groups…'}</p>}
    </div>;
  }

  if (!canAccessIam) return null;
  if (loading) {
    return (
      <div className="text-muted-foreground grid h-full place-items-center text-sm">
        {t('common.states.loadingIamData')}
      </div>
    );
  }

  return (
    <div className="bg-background text-foreground min-h-screen">
      <header className="bg-card border-border border-b px-4 py-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{t('page.title')}</h1>
            <p className="text-muted-foreground mt-1 text-sm">{t('page.description')}</p>
          </div>
          <Button variant="outline" onClick={() => void loadAll()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            {t('common.actions.refresh')}
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        {errorMessage && (
          <div className="border-destructive/40 bg-destructive/10 text-destructive mb-6 rounded-lg border px-4 py-3 text-sm">
            {errorMessage}
          </div>
        )}

        <div className="border-border mb-6 flex gap-1 overflow-x-auto border-b pb-1">
          {canReadUsers && <button
            onClick={() => setActiveTab('users')}
            className={cn(
              'flex items-center space-x-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors',
              activeTab === 'users'
                ? 'border-primary text-primary'
                : 'text-muted-foreground hover:text-foreground hover:border-border border-transparent',
            )}
          >
            <Users size={18} />
            <span>{t('tabs.users')}</span>
          </button>}
          {canReadRoles && <button
            onClick={() => setActiveTab('roles')}
            className={cn(
              'flex items-center space-x-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors',
              activeTab === 'roles'
                ? 'border-primary text-primary'
                : 'text-muted-foreground hover:text-foreground hover:border-border border-transparent',
            )}
          >
            <Shield size={18} />
            <span>{t('tabs.rolesPermissions')}</span>
          </button>}
          {canReadStaffGroups && <button
            type="button"
            aria-pressed={activeTab === 'staffGroups'}
            onClick={() => setActiveTab('staffGroups')}
            className={cn(
              'flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors',
              activeTab === 'staffGroups' ? 'border-primary text-primary' : 'text-muted-foreground hover:text-foreground hover:border-border border-transparent',
            )}
          >
            <Users size={18} aria-hidden="true" />
            <StaffGroupsTabLabel />
          </button>}
          {canReadSecurity && <button
            onClick={() => setActiveTab('sessionSecurity')}
            className={cn(
              'flex items-center space-x-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors',
              activeTab === 'sessionSecurity'
                ? 'border-primary text-primary'
                : 'text-muted-foreground hover:text-foreground hover:border-border border-transparent',
            )}
          >
            <Key size={18} />
            <span>{t('tabs.sessionSecurity')}</span>
          </button>}
        </div>

        {staffGroupsPanel}

        {activeTab === 'users' && (
          <div className="bg-card border-border overflow-hidden rounded-xl border shadow-sm">
            <div className="border-border flex flex-col justify-between gap-4 border-b p-4 sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-96">
                <Search
                  className="text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2"
                  size={18}
                />
                <input
                  type="text"
                  placeholder={t('users.searchPlaceholder')}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  className="bg-background border-border focus:ring-primary/40 w-full rounded-lg border py-2 pl-10 pr-4 text-sm focus:outline-none focus:ring-2"
                />
              </div>
              <Button onClick={() => openAssignRoleModal()}>
                <Plus className="mr-2 h-4 w-4" />
                {t('common.actions.assignRole')}
              </Button>
            </div>
            <div className="space-y-4 p-4 md:hidden">
              {filteredUsers.map((user) => {
                const fullName =
                  `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() ||
                  user.username ||
                  user.email ||
                  user.sub;
                const initials = fullName
                  .split(' ')
                  .map((part) => part[0] ?? '')
                  .join('')
                  .slice(0, 2)
                  .toUpperCase();
                const userBindings = userBindingsBySub.get(user.sub) ?? [];
                const isActive = user.enabled !== false;
                const statusLabel = isActive
                  ? t('common.states.active')
                  : t('common.states.inactive');
                return (
                  <div key={user.sub} className="border-border rounded-lg border p-4">
                    <div className="flex items-start gap-3">
                      <div className="bg-primary/15 text-primary flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold">
                        {initials || 'U'}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">{fullName}</div>
                        <div className="text-muted-foreground break-all text-sm">
                          {user.email ?? user.username ?? user.sub}
                        </div>
                      </div>
                    </div>
                    <div className="mt-4 flex flex-col gap-3 text-sm">
                      <div>
                        <div className="text-muted-foreground text-xs uppercase tracking-wide">
                          {t('common.labels.role')}
                        </div>
                        {userBindings.length ? (
                          <div className="mt-2 flex flex-col gap-2">
                            {userBindings.map((binding, index) => {
                              const bindingId = binding.id?.trim();
                              const key =
                                bindingId ||
                                `${binding.roleId}-${binding.scope}-${binding.scopeId ?? ''}-${index}`;
                              return (
                                <div
                                  key={key}
                                  className="border-border bg-muted/40 flex flex-col gap-2 rounded-md border p-2 sm:flex-row sm:items-center sm:justify-between"
                                >
                                  <div className="min-w-0">
                                    <div className="text-foreground break-words text-xs font-medium">
                                      {binding.label}
                                    </div>
                                    {binding.hasConstraints ? (
                                      <div className="text-muted-foreground mt-1 text-[11px]">
                                        {t('users.constraintsApplied')}
                                      </div>
                                    ) : null}
                                  </div>
                                  {canRevokeBindings ? (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="text-destructive hover:text-destructive shrink-0"
                                      disabled={!bindingId}
                                      title={t('users.revokeBinding')}
                                      onClick={() => void deleteBinding(binding.id)}
                                    >
                                      <Trash2 className="mr-2 h-3.5 w-3.5" />
                                      {t('users.revokeBinding')}
                                    </Button>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="border-border bg-muted text-foreground mt-1 inline-flex items-center rounded-md border px-2.5 py-1 text-xs font-medium">
                            {t('common.states.unassigned')}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isActive ? (
                          <CheckCircle2 size={16} className="text-emerald-500" />
                        ) : (
                          <XCircle size={16} className="text-muted-foreground" />
                        )}
                        <span
                          className={
                            isActive ? 'text-sm text-emerald-600' : 'text-muted-foreground text-sm'
                          }
                        >
                          {statusLabel}
                        </span>
                      </div>
                    </div>
                    <div className="mt-4 flex justify-end">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openAssignRoleModal(user.sub)}
                        >
                          <Edit2 className="mr-2 h-4 w-4" />
                          {t('common.actions.assignRole')}
                        </Button>
                        {canRevokeBindings && user.enabled !== false ? (
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => {
                              if (window.confirm(t('users.confirmDisable', { name: fullName }))) {
                                void disableUserAccount(user.id);
                              }
                            }}
                          >
                            {t('common.actions.disable')}
                          </Button>
                        ) : null}
                        {canRevokeBindings ? (
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => {
                              if (window.confirm(t('users.confirmDelete', { name: fullName }))) {
                                void deleteUserAccount(user.id);
                              }
                            }}
                          >
                            {t('common.actions.delete')}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
              {!filteredUsers.length && (
                <div className="border-border text-muted-foreground rounded-lg border border-dashed px-4 py-10 text-center text-sm">
                  {t('users.noResults')}
                </div>
              )}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="bg-muted/40 text-muted-foreground text-xs uppercase tracking-wider">
                    <th className="px-6 py-4 font-medium">{t('common.labels.user')}</th>
                    <th className="px-6 py-4 font-medium">{t('common.labels.role')}</th>
                    <th className="px-6 py-4 font-medium">{t('common.labels.status')}</th>
                    <th className="px-6 py-4 font-medium">{t('common.labels.lastLogin')}</th>
                    <th className="px-6 py-4 text-right font-medium">
                      {t('common.labels.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {filteredUsers.map((user) => {
                    const fullName =
                      `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() ||
                      user.username ||
                      user.email ||
                      user.sub;
                    const initials = fullName
                      .split(' ')
                      .map((part) => part[0] ?? '')
                      .join('')
                      .slice(0, 2)
                      .toUpperCase();
                    const userBindings = userBindingsBySub.get(user.sub) ?? [];
                    const isActive = user.enabled !== false;
                    const statusLabel = isActive
                      ? t('common.states.active')
                      : t('common.states.inactive');
                    return (
                      <tr key={user.sub} className="hover:bg-muted/20 group transition-colors">
                        <td className="px-6 py-4">
                          <div className="flex items-center space-x-3">
                            <div className="bg-primary/15 text-primary flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold">
                              {initials || 'U'}
                            </div>
                            <div>
                              <div className="font-medium">{fullName}</div>
                              <div className="text-muted-foreground text-sm">
                                {user.email ?? user.username ?? user.sub}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          {userBindings.length ? (
                            <div className="flex max-w-xl flex-col gap-2">
                              {userBindings.map((binding, index) => {
                                const bindingId = binding.id?.trim();
                                const key =
                                  bindingId ||
                                  `${binding.roleId}-${binding.scope}-${binding.scopeId ?? ''}-${index}`;
                                return (
                                  <div
                                    key={key}
                                    className="border-border bg-muted/40 flex items-center justify-between gap-3 rounded-md border px-2.5 py-2"
                                  >
                                    <div className="min-w-0">
                                      <div className="text-foreground break-words text-xs font-medium">
                                        {binding.label}
                                      </div>
                                      {binding.hasConstraints ? (
                                        <div className="text-muted-foreground mt-1 text-[11px]">
                                          {t('users.constraintsApplied')}
                                        </div>
                                      ) : null}
                                    </div>
                                    {canRevokeBindings ? (
                                      <button
                                        className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 shrink-0 rounded-md p-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                                        disabled={!bindingId}
                                        title={t('users.revokeBinding')}
                                        aria-label={t('users.revokeBinding')}
                                        onClick={() => void deleteBinding(binding.id)}
                                      >
                                        <Trash2 size={15} />
                                      </button>
                                    ) : null}
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="bg-muted text-foreground border-border inline-flex items-center rounded-md border px-2.5 py-1 text-xs font-medium">
                              {t('common.states.unassigned')}
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex items-center space-x-1.5">
                            {isActive ? (
                              <CheckCircle2 size={16} className="text-emerald-500" />
                            ) : (
                              <XCircle size={16} className="text-muted-foreground" />
                            )}
                            <span
                              className={
                                isActive
                                  ? 'text-sm text-emerald-600'
                                  : 'text-muted-foreground text-sm'
                              }
                            >
                              {statusLabel}
                            </span>
                          </div>
                        </td>
                        <td className="text-muted-foreground px-6 py-4 text-sm">
                          {t('common.states.notAvailable')}
                        </td>
                        <td className="px-6 py-4 text-right">
                          <div className="flex items-center justify-end space-x-2 opacity-100 transition-opacity lg:opacity-0 lg:group-hover:opacity-100">
                            <button
                              className="text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-md p-1.5 transition-colors"
                              onClick={() => openAssignRoleModal(user.sub)}
                            >
                              <Edit2 size={16} />
                            </button>
                            {canRevokeBindings && user.enabled !== false ? (
                              <button
                                className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md p-1.5 transition-colors"
                                onClick={() => {
                                  if (
                                    window.confirm(t('users.confirmDisable', { name: fullName }))
                                  ) {
                                    void disableUserAccount(user.id);
                                  }
                                }}
                              >
                                <XCircle size={16} />
                              </button>
                            ) : null}
                            {canRevokeBindings ? (
                              <button
                                className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md p-1.5 transition-colors"
                                onClick={() => {
                                  if (
                                    window.confirm(t('users.confirmDelete', { name: fullName }))
                                  ) {
                                    void deleteUserAccount(user.id);
                                  }
                                }}
                              >
                                <Trash2 size={16} />
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!filteredUsers.length && (
                    <tr>
                      <td
                        colSpan={5}
                        className="text-muted-foreground px-6 py-10 text-center text-sm"
                      >
                        {t('users.noResults')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'roles' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {roles.map((role) => (
                <div
                  key={role.id}
                  className="bg-card border-border rounded-xl border p-6 shadow-sm"
                >
                  <div className="mb-4 flex items-start justify-between">
                    <div className="flex items-center space-x-3">
                      <div className="bg-primary/10 text-primary rounded-lg p-2">
                        <Shield size={24} />
                      </div>
                      <div className="space-y-1">
                        <h3 className="text-lg font-semibold">
                          {formatIamRoleDisplayName(role, (key) => t(key as never))}
                        </h3>
                        {role.builtIn ? (
                          <span className="bg-muted text-muted-foreground inline-flex rounded-full px-2 py-0.5 text-xs font-medium">
                            {t('roles.builtInBadge')}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <button className="text-muted-foreground hover:text-foreground">
                      <MoreVertical size={18} />
                    </button>
                  </div>
                  <p className="text-muted-foreground mb-6 min-h-[40px] text-sm">
                    {role.description || t('common.states.noDescription')}
                  </p>
                  <div className="border-border flex items-center justify-between border-t pt-4">
                    <div className="text-muted-foreground text-sm">
                      {t('roles.userCount', { count: roleUserCount.get(role.id) ?? 0 })}
                    </div>
                    <div className="flex items-center gap-2">
                      {!role.builtIn ? (
                        <button
                          ref={editingRole?.id === role.id ? roleModalTriggerRef : undefined}
                          className="text-primary text-sm font-medium hover:underline"
                          onClick={() => {
                            setEditingRole(role);
                            setRoleName(role.name);
                            setRoleDescription(role.description ?? '');
                            setRolePermissionIds((role.permissionIds ?? []).filter(id => !isExplicitOnlyPermission(id) || role.explicitPermissionIds?.includes(id)));
                            setPermissionFilter('');
                            setIsRoleModalOpen(true);
                          }}
                        >
                          {t('common.actions.edit')}
                        </button>
                      ) : (
                        <span className="text-muted-foreground text-sm">
                          {t('roles.managedBySystem')}
                        </span>
                      )}
                      {!role.builtIn && (
                        <button
                          className="text-destructive text-sm font-medium hover:underline"
                          onClick={() => void deleteRole(role.id)}
                        >
                          {t('common.actions.delete')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              <button
                ref={editingRole ? undefined : roleModalTriggerRef}
                className="bg-muted/30 border-border text-muted-foreground hover:text-primary hover:border-primary/40 flex min-h-[200px] flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 transition-all"
                onClick={() => {
                  setEditingRole(null);
                  setRoleName('');
                  setRoleDescription('');
                  setRolePermissionIds([]);
                  setPermissionFilter('');
                  setIsRoleModalOpen(true);
                }}
              >
                <Plus size={32} className="mb-3" />
                <span className="font-medium">{t('roles.createCustomRole')}</span>
              </button>
            </div>

            <div className="bg-card border-border rounded-xl border p-6 shadow-sm">
              <h3 className="mb-3 text-base font-semibold">{t('roles.permissionCatalog')}</h3>
              <div className="grid gap-3 md:grid-cols-4">
                <select
                  className="border-border bg-background w-full rounded-md border px-2 py-2 text-sm"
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
                  <option value="">{t('common.select.service')}</option>
                  {SERVICE_OPTIONS.map((service) => (
                    <option key={service} value={service}>
                      {service}
                    </option>
                  ))}
                </select>
                <select
                  className="border-border bg-background w-full rounded-md border px-2 py-2 text-sm"
                  value={permissionDraft.resource}
                  disabled={!permissionDraft.service}
                  onChange={(e) =>
                    setPermissionDraft((prev) => ({
                      ...prev,
                      resource: e.target.value,
                      action: '',
                    }))
                  }
                >
                  <option value="">{t('common.select.resource')}</option>
                  {resourceOptions.map((resource) => (
                    <option key={resource} value={resource}>
                      {resource}
                    </option>
                  ))}
                </select>
                <select
                  className="border-border bg-background w-full rounded-md border px-2 py-2 text-sm"
                  value={permissionDraft.action}
                  disabled={!permissionDraft.service || !permissionDraft.resource}
                  onChange={(e) =>
                    setPermissionDraft((prev) => ({ ...prev, action: e.target.value }))
                  }
                >
                  <option value="">{t('common.select.action')}</option>
                  {actionOptions.map((action) => (
                    <option key={action} value={action}>
                      {action}
                    </option>
                  ))}
                </select>
                <Button onClick={() => void savePermission()} disabled={!permissionPreview}>
                  {t('common.actions.savePermission')}
                </Button>
              </div>
              <div className="text-muted-foreground mt-3 text-xs">
                {t('common.labels.preview')}:{' '}
                <span className="text-foreground font-mono">
                  {permissionPreview || t('roles.previewEmpty')}
                </span>
              </div>
              <div className="border-border/60 divide-border/40 mt-4 max-h-44 divide-y overflow-auto rounded-md border">
                {permissionOptions.map((key) => (
                  <div key={key} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="break-all font-mono text-xs">{key}</span>
                    <button
                      className="text-muted-foreground hover:text-destructive transition-colors"
                      onClick={() => void deletePermission(key)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-card border-border rounded-xl border p-6 shadow-sm">
              <div className="mb-4">
                <h3 className="text-base font-semibold">{t('machineBindings.title')}</h3>
                <p className="text-muted-foreground mt-1 text-sm">
                  {t('machineBindings.descriptionPrefix')}
                  <span className="font-mono">machine.live.reader</span>
                  {t('machineBindings.descriptionSuffix')}
                </p>
              </div>

              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                <div>
                  <Label>{t('machineBindings.labels.principalType')}</Label>
                  <select
                    className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                    value={machinePrincipalType}
                    onChange={(e) =>
                      setMachinePrincipalType(e.target.value as MachinePrincipalType)
                    }
                  >
                    <option value="client">{t('machineBindings.principalTypes.client')}</option>
                    <option value="device">{t('machineBindings.principalTypes.device')}</option>
                  </select>
                </div>
                <div>
                  <Label>
                    {machinePrincipalType === 'client'
                      ? t('machineBindings.labels.clientId')
                      : t('machineBindings.labels.deviceId')}
                  </Label>
                  {machinePrincipalType === 'client' && serviceClientMachineOptions.length ? (
                    <select
                      className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                      value={machinePrincipalId}
                      onChange={(e) => setMachinePrincipalId(e.target.value)}
                    >
                      <option value="">{t('machineBindings.placeholders.clientId')}</option>
                      {serviceClientMachineOptions.map((client) => (
                        <option key={client.value} value={client.value}>
                          {client.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Input
                      className="mt-1"
                      placeholder={
                        machinePrincipalType === 'client'
                          ? t('machineBindings.placeholders.clientId')
                          : t('machineBindings.placeholders.deviceId')
                      }
                      value={machinePrincipalId}
                      onChange={(e) => setMachinePrincipalId(e.target.value)}
                    />
                  )}
                </div>
                <div>
                  <Label>{t('common.labels.role')}</Label>
                  <select
                    className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                    value={machineRoleId}
                    onChange={(e) => setMachineRoleId(e.target.value)}
                  >
                    <option value="">{t('common.select.role')}</option>
                    {roles.map((role) => (
                      <option key={role.id} value={role.id}>
                        {formatIamRoleDisplayName(role, (key) => t(key as never))} ({role.id})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label>{t('common.labels.scope')}</Label>
                  <select
                    className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                    value={machineScope}
                    onChange={(e) => {
                      const nextScope = e.target.value as BindingScope;
                      setMachineScope(nextScope);
                      if (nextScope === 'global') {
                        setMachineScopeId('');
                      }
                    }}
                  >
                    <option value="global">{t('machineBindings.scopeOptions.global')}</option>
                    <option value="site">{t('machineBindings.scopeOptions.site')}</option>
                    <option value="zone">{t('machineBindings.scopeOptions.zone')}</option>
                    <option value="camera">{t('machineBindings.scopeOptions.camera')}</option>
                  </select>
                </div>
              </div>

              {machineScope === 'site' ? (
                <div className="mt-3">
                  <Label>{t('common.labels.siteId')}</Label>
                  {siteOptions.length ? (
                    <select
                      className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                      value={machineScopeId}
                      onChange={(e) => setMachineScopeId(e.target.value)}
                    >
                      <option value="">{t('common.select.site')}</option>
                      {siteOptions.map((site) => (
                        <option key={site.id} value={site.id}>
                          {site.name} ({site.id})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Input
                      className="mt-1"
                      placeholder={t('machineBindings.placeholders.siteId')}
                      value={machineScopeId}
                      onChange={(e) => setMachineScopeId(e.target.value)}
                    />
                  )}
                </div>
              ) : machineScope !== 'global' ? (
                <div className="mt-3">
                  <Label>{t('common.labels.scopeId')}</Label>
                  <Input
                    className="mt-1"
                    placeholder={
                      machineScope === 'camera'
                        ? t('machineBindings.placeholders.cameraScopeId')
                        : t('common.placeholders.scopeId', { scope: scopeLabel(machineScope) })
                    }
                    value={machineScopeId}
                    onChange={(e) => setMachineScopeId(e.target.value)}
                  />
                </div>
              ) : null}

              <div className="border-border/60 bg-muted/20 text-muted-foreground mt-3 rounded-lg border p-3 text-xs">
                <p>
                  {machinePrincipalType === 'client'
                    ? t('machineBindings.help.client')
                    : t('machineBindings.help.device')}
                </p>
                {machineScope === 'global' && (
                  <p className="mt-1">{t('machineBindings.help.global')}</p>
                )}
                {machineScope === 'site' && (
                  <p className="mt-1">{t('machineBindings.help.site')}</p>
                )}
                {machineScope === 'camera' && (
                  <p className="mt-1">{t('machineBindings.help.camera')}</p>
                )}
                {machineCameraAliasWarning && (
                  <p className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-amber-200">
                    {machineCameraAliasWarning}
                  </p>
                )}
              </div>

              {machineScope === 'camera' && (
                <div className="border-border mt-4 rounded-lg border p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                      <h4 className="text-sm font-semibold">
                        {t('machineBindings.cameraPicker.title')}
                      </h4>
                      <p className="text-muted-foreground text-xs">
                        {t('machineBindings.cameraPicker.description')}
                      </p>
                    </div>
                    <div className="w-full sm:max-w-sm">
                      <Label>{t('common.labels.searchCameras')}</Label>
                      <Input
                        className="mt-1"
                        placeholder={t('machineBindings.placeholders.searchCamera')}
                        value={machineCameraSearch}
                        onChange={(e) => setMachineCameraSearch(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="border-border/60 mt-3 max-h-72 overflow-auto rounded-md border">
                    {filteredMachineCameras.length ? (
                      <div className="divide-border/40 divide-y">
                        {filteredMachineCameras.map((camera) => (
                          <div
                            key={camera.id}
                            className="grid gap-3 px-3 py-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] md:items-center"
                          >
                            <div className="min-w-0">
                              <div className="font-medium">{camera.name}</div>
                              <div className="text-muted-foreground text-xs">
                                {t('machineBindings.cameraMeta.site')}:{' '}
                                {siteNameById.get(camera.site) ?? camera.site} |{' '}
                                {t('machineBindings.cameraMeta.agent')}:{' '}
                                <span className="font-mono">{camera.agentId}</span>
                              </div>
                            </div>
                            <div className="text-xs">
                              <div className="text-muted-foreground">
                                {t('machineBindings.cameraMeta.alias')}:{' '}
                                <span className="text-foreground font-mono">{camera.cameraId}</span>
                              </div>
                              <div className="text-muted-foreground">
                                {t('machineBindings.cameraMeta.scopeId')}:{' '}
                                <span className="text-foreground break-all font-mono">
                                  {camera.id}
                                </span>
                              </div>
                            </div>
                            <Button
                              size="sm"
                              variant={machineScopeId === camera.id ? 'default' : 'outline'}
                              onClick={() => setMachineScopeId(camera.id)}
                            >
                              {machineScopeId === camera.id
                                ? t('common.actions.selected')
                                : t('common.actions.useId')}
                            </Button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-muted-foreground px-3 py-6 text-sm">
                        {t('machineBindings.cameraPicker.noMatches')}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="mt-4">
                <Label>{t('common.labels.constraintsJsonOptional')}</Label>
                <textarea
                  rows={4}
                  className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 font-mono text-sm"
                  placeholder={t('machineBindings.placeholders.constraintsJson')}
                  value={machineConstraintsText}
                  onChange={(e) => setMachineConstraintsText(e.target.value)}
                />
              </div>

              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-muted-foreground text-xs">
                  {t('machineBindings.scopeSummary.camera')}{' '}
                  <span className="font-mono">{MACHINE_SCOPE_TOKENS.camera}</span>.{' '}
                  {t('machineBindings.scopeSummary.site')}{' '}
                  <span className="font-mono">{MACHINE_SCOPE_TOKENS.site}</span>.{' '}
                  {t('machineBindings.scopeSummary.global')}{' '}
                  <span className="font-mono">{MACHINE_SCOPE_TOKENS.global}</span>.
                </p>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={resetMachineBindingDraft}>
                    {t('common.actions.reset')}
                  </Button>
                  <Button onClick={() => void saveMachineBinding()}>
                    {t('common.actions.saveMachineBinding')}
                  </Button>
                </div>
              </div>

              <div className="border-border/60 mt-4 rounded-lg border p-3">
                <h4 className="text-sm font-semibold">
                  {t('machineBindings.existingBindingsTitle')}
                </h4>
                <div className="mt-3 space-y-2">
                  {machineBindings.length ? (
                    machineBindings.map((binding) => (
                      <div
                        key={binding.id}
                        className="border-border/60 flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 text-sm">
                          <div className="font-medium">
                            {t('machineBindings.bindingPrincipal', {
                              type: machinePrincipalTypeLabel(
                                binding.principalType as MachinePrincipalType,
                              ),
                              id: binding.principalId,
                            })}
                          </div>
                          <div className="text-muted-foreground text-xs">
                            {t('machineBindings.bindingMeta', {
                              roleId: binding.roleId,
                              bindingLabel: formatBindingLabel(binding),
                            })}
                          </div>
                        </div>
                        {canRevokeBindings ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void deleteBinding(binding.id)}
                          >
                            {t('common.actions.delete')}
                          </Button>
                        ) : null}
                      </div>
                    ))
                  ) : (
                    <p className="text-muted-foreground text-xs">
                      {t('machineBindings.noBindings')}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'sessionSecurity' && (
          <div className="bg-card border-border rounded-xl border p-4 shadow-sm sm:p-8">
            <div className="text-center">
              <Key className="text-muted-foreground mx-auto mb-4 h-16 w-16" />
              <h2 className="mb-2 text-xl font-semibold">{t('sessionSecurity.title')}</h2>
              <p className="text-muted-foreground mb-2 text-sm">
                {t('sessionSecurity.description')}
              </p>
              <p className="text-muted-foreground mb-6 text-xs">
                {t('sessionSecurity.apiKeyNote')}
              </p>
            </div>
            <div className="border-border mb-4 space-y-3 rounded-lg border p-4">
              <h3 className="text-sm font-semibold">{t('sessionSecurity.activeSessionsTitle')}</h3>
              <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto_auto] md:items-end">
                <div>
                  <Label>{t('common.labels.user')}</Label>
                  <select
                    className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                    value={sessionTargetUserId}
                    onChange={(e) => {
                      const nextUserId = e.target.value;
                      setSessionTargetUserId(nextUserId);
                      void loadSelectedUserSessions(nextUserId);
                    }}
                  >
                    <option value="">{t('common.select.user')}</option>
                    {users.map((user) => (
                      <option key={user.id} value={user.id}>
                        {`${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() ||
                          user.email ||
                          user.username ||
                          user.id}
                      </option>
                    ))}
                  </select>
                </div>
                <Button
                  variant="outline"
                  onClick={() => void loadSelectedUserSessions()}
                  disabled={!sessionTargetUserId.trim() || sessionManagementBusy}
                >
                  {t('common.actions.refreshSessions')}
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => void logoutSelectedUserSessions()}
                  disabled={!sessionTargetUserId.trim() || sessionManagementBusy}
                >
                  {t('common.actions.signOutSelectedUser')}
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => void logoutAllSessions()}
                  disabled={sessionManagementBusy}
                >
                  {t('common.actions.signOutAllUsers')}
                </Button>
              </div>
              <div className="border-border/60 max-h-56 overflow-auto rounded-lg border p-3">
                {sessionRows.length ? (
                  <div className="space-y-2 text-xs">
                    {sessionRows.map((row) => (
                      <div key={row.id} className="border-border rounded-md border p-2">
                        <div className="font-mono">
                          {t('sessionSecurity.labels.session')}: {row.id}
                        </div>
                        <div className="text-muted-foreground">
                          {t('sessionSecurity.labels.ip')}: {row.ipAddress ?? '-'} |{' '}
                          {t('sessionSecurity.labels.start')}: {row.start ?? '-'} |{' '}
                          {t('sessionSecurity.labels.lastAccess')}: {row.lastAccess ?? '-'}
                        </div>
                        <div className="text-muted-foreground">
                          {t('sessionSecurity.labels.clients')}: {row.clients?.join(', ') || '-'}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : sessionLookupFailed ? (
                  <p className="text-destructive text-xs">
                    {t('sessionSecurity.empty.lookupFailed')}
                  </p>
                ) : (
                  <p className="text-muted-foreground text-xs">
                    {sessionTargetUserId.trim()
                      ? t('sessionSecurity.empty.selectedUser')
                      : t('sessionSecurity.empty.noUserSelected')}
                  </p>
                )}
              </div>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="border-border space-y-3 rounded-lg border p-4">
                <div className="flex gap-2">
                  <button
                    onClick={() => setRevocationMode('sid')}
                    className={cn(
                      'flex-1 rounded-md border px-3 py-2 text-xs',
                      revocationMode === 'sid'
                        ? 'border-destructive/50 bg-destructive/10 text-destructive'
                        : 'border-border text-muted-foreground',
                    )}
                  >
                    {t('sessionSecurity.revocationModes.sid')}
                  </button>
                  <button
                    onClick={() => setRevocationMode('jti')}
                    className={cn(
                      'flex-1 rounded-md border px-3 py-2 text-xs',
                      revocationMode === 'jti'
                        ? 'border-destructive/50 bg-destructive/10 text-destructive'
                        : 'border-border text-muted-foreground',
                    )}
                  >
                    {t('sessionSecurity.revocationModes.jti')}
                  </button>
                </div>
                {revocationMode === 'sid' ? (
                  <Input
                    placeholder={t('sessionSecurity.placeholders.sid')}
                    value={revocationSid}
                    onChange={(e) => setRevocationSid(e.target.value)}
                  />
                ) : (
                  <Input
                    placeholder={t('sessionSecurity.placeholders.jti')}
                    value={revocationJti}
                    onChange={(e) => setRevocationJti(e.target.value)}
                  />
                )}
                <Input
                  placeholder={t('common.placeholders.reason')}
                  value={revocationReason}
                  onChange={(e) => setRevocationReason(e.target.value)}
                />
                <Button
                  variant="destructive"
                  className="w-full"
                  onClick={() => void applyRevocation()}
                >
                  {t('common.actions.applyRevocation')}
                </Button>
              </div>
              <div className="border-border max-h-56 overflow-auto rounded-lg border p-4">
                <h3 className="mb-2 text-sm font-semibold">
                  {t('sessionSecurity.recentRevocationsTitle')}
                </h3>
                <div className="space-y-2">
                  {revocations.map((row, index) => (
                    <div
                      key={`${row.sid ?? ''}:${row.jti ?? ''}:${index}`}
                      className="border-border rounded-md border p-2 text-xs"
                    >
                      <div className="font-mono">
                        {t('sessionSecurity.labels.sid')}: {row.sid ?? '-'}
                      </div>
                      <div className="font-mono">
                        {t('sessionSecurity.labels.jti')}: {row.jti ?? '-'}
                      </div>
                      <div className="text-muted-foreground">
                        {row.reason ?? t('common.states.noReason')} | {row.revokedAt ?? '-'}
                      </div>
                    </div>
                  ))}
                  {!revocations.length && (
                    <p className="text-muted-foreground text-xs">
                      {t('sessionSecurity.noRevocations')}
                    </p>
                  )}
                </div>
              </div>
            </div>
            <div className="border-border mt-4 max-h-56 overflow-auto rounded-lg border p-4">
              <h3 className="mb-2 text-sm font-semibold">
                {t('sessionSecurity.recentAuditTitle')}
              </h3>
              <div className="space-y-2 text-xs">
                {auditRows.slice(0, 30).map((row, index) => (
                  <div
                    key={`${row.action}:${row.actorId}:${index}`}
                    className="border-border/50 border-b pb-2"
                  >
                    <div className="font-mono">
                      {row.action}{' '}
                      <span
                        className={
                          row.decision === 'allow' ? 'text-emerald-500' : 'text-destructive'
                        }
                      >
                        {t(`sessionSecurity.auditDecisions.${row.decision}`)}
                      </span>
                    </div>
                    <div className="text-muted-foreground">
                      {t('sessionSecurity.labels.actor')}: {row.actorId}{' '}
                      {row.createdAt ? `| ${row.createdAt}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>

      <Dialog
        open={isAssignModalOpen}
        onOpenChange={(open) => {
          setIsAssignModalOpen(open);
          if (!open) {
            setSelectedUserSub('');
            resetAssignBindingDraft();
          }
        }}
      >
        <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('common.actions.assignRole')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="iam-assign-user">{t('common.labels.user')}</Label>
              <select
                id="iam-assign-user"
                className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                value={selectedUserSub}
                onChange={(e) => setSelectedUserSub(e.target.value)}
              >
                <option value="">{t('common.select.user')}</option>
                {users.map((user) => (
                  <option key={user.sub} value={user.sub}>
                    {`${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() ||
                      user.email ||
                      user.username ||
                      user.sub}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="iam-assign-role">{t('common.labels.role')}</Label>
              <select
                id="iam-assign-role"
                className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                value={selectedRoleId}
                onChange={(e) => setSelectedRoleId(e.target.value)}
              >
                <option value="">{t('common.select.role')}</option>
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {formatIamRoleDisplayName(role, (key) => t(key as never))}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="iam-assign-scope">{t('common.labels.scope')}</Label>
              <select
                id="iam-assign-scope"
                className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                value={selectedScope}
                onChange={(e) => {
                  const nextScope = e.target.value as BindingScope;
                  setSelectedScope(nextScope);
                  setSelectedScopeId('');
                  setSelectedCameraScopeIds([]);
                }}
              >
                <option value="global">{t('assignRole.scopeOptions.global')}</option>
                <option value="site">{t('assignRole.scopeOptions.site')}</option>
                <option value="zone">{t('assignRole.scopeOptions.zone')}</option>
                <option value="camera">{t('assignRole.scopeOptions.camera')}</option>
              </select>
            </div>
            {selectedScope === 'site' && (
              <div>
                <Label htmlFor="iam-assign-site">{t('common.labels.siteId')}</Label>
                {siteOptions.length ? (
                  <select
                    id="iam-assign-site"
                    className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                    value={selectedScopeId}
                    onChange={(e) => setSelectedScopeId(e.target.value)}
                  >
                    <option value="">{t('common.select.site')}</option>
                    {siteOptions.map((site) => (
                      <option key={site.id} value={site.id}>
                        {site.name} ({site.id})
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    id="iam-assign-site"
                    className="mt-1"
                    placeholder={t('common.placeholders.scopeId', {
                      scope: scopeLabel('site'),
                    })}
                    value={selectedScopeId}
                    onChange={(e) => setSelectedScopeId(e.target.value)}
                  />
                )}
              </div>
            )}
            {selectedScope === 'zone' && (
              <div>
                <Label htmlFor="iam-assign-zone">{scopeLabel('zone')}</Label>
                {zoneOptions.length ? (
                  <select
                    id="iam-assign-zone"
                    className="border-border bg-background mt-1 w-full rounded-md border px-3 py-2 text-sm"
                    value={selectedScopeId}
                    onChange={(e) => setSelectedScopeId(e.target.value)}
                  >
                    <option value="">{t('assignRole.selectZone')}</option>
                    {zoneOptions.map((zone) => (
                      <option key={zone.id} value={zone.id}>
                        {zone.name} ({zone.id})
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    id="iam-assign-zone"
                    className="mt-1"
                    placeholder={t('common.placeholders.scopeId', {
                      scope: scopeLabel('zone'),
                    })}
                    value={selectedScopeId}
                    onChange={(e) => setSelectedScopeId(e.target.value)}
                  />
                )}
                {selectedScopeId && (
                  <div className="border-border bg-muted/30 mt-3 rounded-md border p-3">
                    <p className="text-sm font-medium">{t('assignRole.zoneScopeIncludes')}</p>
                    <div className="mt-2 max-h-36 space-y-2 overflow-y-auto">
                      {userCameraOptions
                        .filter((camera) => camera.zoneId?.trim() === selectedScopeId)
                        .map((camera) => (
                          <div key={camera.id} className="text-muted-foreground text-xs">
                            <span className="text-foreground font-medium">
                              {(camera.name || camera.cameraId || camera.id).trim()}
                            </span>
                            <span> ({camera.id})</span>
                          </div>
                        ))}
                      {!userCameraOptions.some(
                        (camera) => camera.zoneId?.trim() === selectedScopeId,
                      ) && (
                        <p className="text-muted-foreground text-xs">
                          {t('assignRole.noCamerasInScope')}
                        </p>
                      )}
                    </div>
                    <p className="text-muted-foreground mt-2 text-xs">
                      {t('assignRole.useSpecificCamerasForPartialZone')}
                    </p>
                  </div>
                )}
              </div>
            )}
            {selectedScope === 'camera' && (
              <div>
                <Label htmlFor="iam-assign-camera">{scopeLabel('camera')}</Label>
                {userCameraOptions.length ? (
                  <div
                    id="iam-assign-camera"
                    className="border-border mt-1 max-h-64 overflow-y-auto rounded-md border"
                  >
                    {userCameraOptions.map((camera) => {
                      const cameraLabel = `${(camera.name || camera.cameraId || camera.id).trim()} (${camera.id})`;
                      const alreadyAssigned = cameraAlreadyAssigned(camera);
                      const checked = alreadyAssigned || selectedCameraScopeIds.includes(camera.id);
                      return (
                        <label
                          key={camera.id}
                          className={cn(
                            'hover:bg-muted/40 flex cursor-pointer items-start gap-3 border-b px-3 py-2 last:border-b-0',
                            alreadyAssigned && 'cursor-not-allowed opacity-70',
                          )}
                        >
                          <input
                            type="checkbox"
                            aria-label={cameraLabel}
                            className="mt-1"
                            checked={checked}
                            disabled={alreadyAssigned}
                            onChange={(e) => {
                              const isChecked = e.target.checked;
                              setSelectedCameraScopeIds((current) => {
                                if (isChecked) {
                                  return current.includes(camera.id)
                                    ? current
                                    : [...current, camera.id];
                                }
                                return current.filter((id) => id !== camera.id);
                              });
                            }}
                          />
                          <span className="min-w-0 text-sm">
                            <span className="block font-medium">{cameraLabel}</span>
                            <span className="text-muted-foreground block text-xs">
                              {camera.cameraId && camera.cameraId !== camera.id
                                ? `${camera.cameraId} · `
                                : ''}
                              {camera.site}
                              {camera.zoneId ? ` / ${camera.zoneId}` : ''}
                            </span>
                            {alreadyAssigned && (
                              <span className="text-muted-foreground mt-1 block text-xs">
                                {t('assignRole.alreadyAssigned')}
                              </span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <Input
                    id="iam-assign-camera"
                    className="mt-1"
                    placeholder={t('common.placeholders.scopeId', {
                      scope: scopeLabel('camera'),
                    })}
                    value={selectedScopeId}
                    onChange={(e) => setSelectedScopeId(e.target.value)}
                  />
                )}
                <p className="text-muted-foreground mt-2 text-xs">
                  {t('assignRole.cameraMultiSelectHelp')}
                </p>
              </div>
            )}
            <p className="text-muted-foreground text-xs">{t('assignRole.helperText')}</p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setIsAssignModalOpen(false);
                setSelectedUserSub('');
                resetAssignBindingDraft();
              }}
            >
              {t('common.actions.cancel')}
            </Button>
            <Button onClick={() => void saveUserBinding()}>{t('common.actions.save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isRoleModalOpen} onOpenChange={setIsRoleModalOpen}>
        <DialogContent
          className="max-h-[90vh] w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-2xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            roleModalTriggerRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {editingRole ? t('roleDialog.title.edit') : t('roleDialog.title.create')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Input
              aria-label={t('roleDialog.placeholders.roleName')}
              aria-describedby="iam-role-name-help"
              aria-invalid={roleName.trim().length > 0 && !isRoleNameValid}
              placeholder={t('roleDialog.placeholders.roleName')}
              value={roleName}
              onChange={(e) => setRoleName(e.target.value)}
            />
            <p id="iam-role-name-help" className="text-muted-foreground text-sm">
              {t('roleDialog.nameHint')}
            </p>
            <Input
              placeholder={t('roleDialog.placeholders.description')}
              value={roleDescription}
              onChange={(e) => setRoleDescription(e.target.value)}
            />
            <Input
              placeholder={t('roleDialog.placeholders.filterPermissions')}
              value={permissionFilter}
              onChange={(e) => setPermissionFilter(e.target.value)}
            />
            <div className="border-border max-h-52 space-y-1 overflow-auto rounded-md border p-2">
              {filteredPermissionOptions.map((permissionId) => {
                const checked = rolePermissionIds.includes(permissionId);
                return (
                  <label
                    key={permissionId}
                    className="hover:bg-muted/40 flex items-center gap-2 rounded px-2 py-1 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setRolePermissionIds((prev) =>
                          checked
                            ? prev.filter((item) => item !== permissionId)
                            : [...prev, permissionId].sort((a, b) => a.localeCompare(b)),
                        )
                      }
                    />
                    <span className="font-mono text-xs">{permissionId}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsRoleModalOpen(false)}>
              {t('common.actions.cancel')}
            </Button>
            <Button onClick={() => void saveRole()}>{t('common.actions.saveRole')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
