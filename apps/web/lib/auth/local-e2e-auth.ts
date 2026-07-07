export type LocalAuthUser = {
  id: string;
  name: string;
  email: string;
  preferredUsername: string;
  tenant: string;
  roles: string[];
};

export const LOCAL_E2E_MAX_AGE_SECONDS = 8 * 60 * 60;
const DEFAULT_TENANT = process.env.E2E_DEFAULT_TENANT ?? 'master';

const LOCAL_E2E_USERS: Record<string, LocalAuthUser> = {
  admin: {
    id: 'e2e-admin',
    name: 'E2E Admin',
    email: 'admin@local.test',
    preferredUsername: 'admin',
    tenant: DEFAULT_TENANT,
    roles: ['admin'],
  },
  operator: {
    id: 'e2e-operator',
    name: 'E2E Operator',
    email: 'operator@local.test',
    preferredUsername: 'operator',
    tenant: DEFAULT_TENANT,
    roles: ['operator'],
  },
  viewer: {
    id: 'e2e-viewer',
    name: 'E2E Viewer',
    email: 'viewer@local.test',
    preferredUsername: 'viewer',
    tenant: DEFAULT_TENANT,
    roles: ['viewer'],
  },
};

export function isLocalE2EAuthEnabled() {
  return process.env.E2E_AUTH_MODE === 'local';
}

export function getLocalE2EUser(role: string | null | undefined): LocalAuthUser | null {
  if (!role) return null;
  return LOCAL_E2E_USERS[role.trim().toLowerCase()] ?? null;
}
