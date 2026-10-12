/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { IamPage } from './iam-page';
import type { EffectiveAccessSummary } from '@/lib/access-control';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const mockTranslate = (key: string) => key;
let mockAccess: EffectiveAccessSummary;
jest.mock('next-intl', () => ({ useTranslations: () => mockTranslate }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { roles: mockAccess.roles } }) }));
jest.mock('@/components/providers/effective-access-provider', () => ({ useEffectiveAccessContext: () => ({ access: mockAccess }) }));
jest.mock('@/hooks/use-mock-data', () => ({
  useInventoryCameras: () => ({ cameras: [] }), useSites: () => ({ sites: [] }), useZonesRegistry: () => ({ zones: [] }),
}));
jest.mock('@/components/ui/dialog', () => ({
  Dialog: () => null, DialogContent: 'div', DialogFooter: 'div', DialogHeader: 'div', DialogTitle: 'h2',
}));

describe('IAM section permissions', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let originalFetch: typeof fetch;
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
});
