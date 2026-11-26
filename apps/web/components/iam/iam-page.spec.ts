/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { IamPage } from './iam-page';
import type { EffectiveAccessSummary } from '@/lib/access-control';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const mockTranslate = (key: string) => key;
const mockToast = jest.fn();
jest.mock('@/hooks/use-toast', () => ({ toast: (...args: unknown[]) => mockToast(...args) }));
let mockAccess: EffectiveAccessSummary;
jest.mock('next-intl', () => ({ useTranslations: () => mockTranslate, useLocale: () => 'en' }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { roles: mockAccess.roles } }) }));
jest.mock('@/components/providers/effective-access-provider', () => ({ useEffectiveAccessContext: () => ({ access: mockAccess }) }));
jest.mock('@/hooks/use-mock-data', () => ({
  useInventoryCameras: () => ({ cameras: [] }), useSites: () => ({ sites: [] }), useZonesRegistry: () => ({ zones: [] }),
}));
jest.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) => open ? children : null, DialogContent: 'div', DialogFooter: 'div', DialogHeader: 'div', DialogTitle: 'h2',
}));

describe('IAM section permissions', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let originalFetch: typeof fetch;
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockToast.mockClear();
    mockAccess = { principalType: 'user', principalIds: ['user'], roles: ['admin'], permissions: [] };
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    originalFetch = globalThis.fetch;
    globalThis.fetch = jest.fn(async () => ({ ok: true, json: async () => [] } as unknown as Response));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    globalThis.fetch = originalFetch;
  });
  const render = () => act(async () => { root.render(React.createElement(IamPage)); });
  const requests = () => (globalThis.fetch as jest.Mock).mock.calls.map(([url]) => url);

  it.each([
    ['iam.permissions.read', ['/web-api/iam/permissions']],
    ['iam.roles.read', ['/web-api/iam/roles']],
    ['iam.bindings.read', ['/web-api/iam/bindings', '/web-api/iam/principals/users?limit=200', '/web-api/service-clients/principal-options']],
    ['iam.revocations.read', ['/web-api/iam/revocations']],
    ['iam.audit.read', ['/web-api/iam/audit?limit=200']],
  ])('requests only the sections authorized by %s', async (permission, expected) => {
    mockAccess.permissions = [permission as string];
    await render();
    expect(requests()).toEqual(expected);
    expect(container.textContent).not.toContain('page.errors.sectionsFailed');
  });

  it('makes zero management requests for a Viewer even with stale management read grants', async () => {
    mockAccess.roles = ['viewer'];
    mockAccess.permissions = ['iam.permissions.read', 'iam.roles.read', 'iam.bindings.read', 'iam.revocations.read', 'iam.audit.read'];
    await render();
    expect(requests()).toEqual([]);
  });

  it('surfaces an authorized request failure instead of treating it as a denial', async () => {
    mockAccess.permissions = ['iam.roles.read'];
    globalThis.fetch = jest.fn(async () => ({ ok: false, status: 403, text: async () => 'insufficient role' } as Response));
    await render();
    expect(requests()).toEqual(['/web-api/iam/roles']);
    expect(container.textContent).toContain('page.errors.sectionsFailed');
  });

  const clickButton = async (text: string) => {
    const button = Array.from(container.querySelectorAll('button')).find((item) => item.textContent === text);
    expect(button).toBeDefined();
    await act(async () => { button!.click(); });
  };

  const openRole = async (name: string) => {
    mockAccess.permissions = ['iam.roles.read', 'iam.permissions.read', 'iam.roles.write'];
    const role = { id: 'new', name: name.trim(), permissionIds: ['camera.streams.read'] };
    let saved = false;
    globalThis.fetch = jest.fn(async (url, init) => {
      if (init?.method === 'POST') {
        saved = true;
        return { ok: true, json: async () => role } as Response;
      }
      if (String(url).endsWith('/roles')) return { ok: true, json: async () => ({ data: saved ? [role] : [] }) } as Response;
      const data = String(url).includes('/permissions') ? [{ key: 'camera.streams.read' }] : [];
      return { ok: true, json: async () => data } as Response;
    });
    await render();
    await clickButton('tabs.rolesPermissions');
    await clickButton('roles.createCustomRole');
    const input = container.querySelector<HTMLInputElement>('input[aria-label="roleDialog.placeholders.roleName"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, name);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
    return input;
  };

  it.each(['', 'ab', 'a'.repeat(65), 'Live Viewer', 'Live-viewer', 'live viewer', 'live/viewer'])(
    'keeps invalid role %j editable and sends zero save requests', async (name) => {
      await openRole(name);
      await clickButton('common.actions.saveRole');
      expect((globalThis.fetch as jest.Mock).mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual([]);
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
        title: 'toasts.invalidRoleName', description: 'roleDialog.nameHint',
      }));
      expect(container.querySelector('input[aria-label="roleDialog.placeholders.roleName"]')).not.toBeNull();
      expect(container.querySelector('#iam-role-name-help')?.textContent).toBe('roleDialog.nameHint');
    },
  );

  it.each(['live-viewer', 'a_1.read', 'abc', 'a'.repeat(64)])(
    'saves valid role %j with its selected permission and trimmed name', async (name) => {
      await openRole(` ${name} `);
      await clickButton('common.actions.saveRole');
      const saves = (globalThis.fetch as jest.Mock).mock.calls.filter(([, init]) => init?.method === 'POST');
      expect(saves).toHaveLength(1);
      expect(JSON.parse(saves[0][1].body)).toEqual({ name, permissionIds: ['camera.streams.read'], status: 'active' });
      expect(mockToast).toHaveBeenCalledWith({ title: 'toasts.roleCreated' });
    },
  );

  it.each([
    ['empty receipt', {}, []],
    ['missing role', { id: 'new' }, []],
    ['different ID', { id: 'new' }, [{ id: 'other' }]],
    ['different name', { id: 'new' }, [{ id: 'new', name: 'other' }]],
    ['extra permission', { id: 'new' }, [{ id: 'new', permissionIds: ['camera.streams.read', 'other'] }]],
  ] as const)('keeps the draft open after an unconfirmed save (%s)', async (_case, receipt, rows) => {
    await openRole('live-viewer');
    const draft = { name: 'live-viewer', permissionIds: ['camera.streams.read'] };
    globalThis.fetch = jest.fn(async (_url, init) => ({
      ok: true, json: async () => init?.method === 'POST'
        ? { ...draft, ...receipt } : { data: rows.map(row => ({ ...draft, ...row })) },
    } as Response));
    await clickButton('common.actions.saveRole');
    expect((globalThis.fetch as jest.Mock).mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
      title: 'toasts.roleSaveFailed', description: expect.stringContaining('before saving again'),
    }));
    expect(container.querySelector('input[aria-label="roleDialog.placeholders.roleName"]')).not.toBeNull();
  });

  it('shows a rejected save reason and keeps the role draft open', async () => {
    await openRole('live-viewer');
    const reads = globalThis.fetch;
    globalThis.fetch = jest.fn(async (url, init) => init?.method === 'POST'
      ? { ok: false, status: 409, text: async () => JSON.stringify({ detail: 'A role with this name already exists' }) } as Response
      : reads(url, init));
    await clickButton('common.actions.saveRole');
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
      title: 'toasts.roleSaveFailed', description: 'A role with this name already exists',
    }));
    expect(container.querySelector<HTMLInputElement>('input[aria-label="roleDialog.placeholders.roleName"]')?.value).toBe('live-viewer');
  });
});
