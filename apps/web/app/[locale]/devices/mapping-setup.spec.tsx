/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import DevicesPage from './page';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated' }) }));
jest.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key.split('.').reduce(
    (copy: any, part: string) => copy?.[part],
    jest.requireActual('@/i18n/messages/en.json').settings.devices,
  ) ?? key,
}));
let mockPermissions = ['topology.device_identity.configure'];
jest.mock('@/hooks/use-effective-access', () => ({
  useEffectiveAccess: () => ({ access: { roles: ['admin'], permissions: mockPermissions }, loading: false }),
}));
jest.mock('@/components/access-denied-state', () => ({
  AccessDeniedState: ({ title }: { title: string }) => <p>{title}</p>,
}));

const originalFetch = globalThis.fetch;
let resolveBody: unknown;
let resolveStatus: number;
let resolveFailure: boolean;
let deviceRows: Array<{ deviceId: string; status: string }>;
const writes: Array<{ url: string; body: unknown }> = [];

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockPermissions = ['topology.device_identity.configure'];
  resolveBody = { data: [{ deviceId: 'connector-current', status: 'active' }] };
  resolveStatus = 200;
  resolveFailure = false;
  deviceRows = [];
  writes.length = 0;
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') writes.push({ url, body: JSON.parse(String(init.body)) });
    let body: unknown = { data: [] };
    let status = 200;
    if (url.includes('/mappings/resolve?')) {
      if (resolveFailure) throw new Error('private transport diagnostic');
      body = resolveBody;
      status = resolveStatus;
    } else if (url.includes('/mappings') && !url.includes('/violations')) {
      body = { data: { deviceId: 'connector-a', agents: [], cameras: [] } };
    } else if (url.includes('?limit=200')) {
      body = { data: deviceRows };
    }
    return { ok: status < 400, status, text: async () => JSON.stringify(body), json: async () => body } as Response;
  });
});

afterEach(() => { globalThis.fetch = originalFetch; });

async function mount() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(<DevicesPage />); });
  return { container, close: async () => { await act(async () => { root.unmount(); }); container.remove(); } };
}

async function fill(container: HTMLElement, placeholder: string, value: string) {
  const input = Array.from(container.querySelectorAll('input')).find((field) => field.placeholder === placeholder)!;
  expect(input).toBeDefined();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(container: HTMLElement, label: string) {
  const button = Array.from(container.querySelectorAll('button')).find((field) => field.textContent === label)!;
  expect(button).toBeDefined();
  await act(async () => { button.click(); });
}

it('renders the owner response IDs and saved statuses without treating inactive matches as authorized', async () => {
  resolveBody = { data: [
    { deviceId: 'connector-active', status: 'active' },
    { deviceId: 'connector-inactive', status: 'inactive' },
    { deviceId: 'connector-unknown' },
  ] };
  const page = await mount();
  try {
    await fill(page.container, 'Floor ID', ' floor-source-a ');
    await fill(page.container, 'Source camera ID', ' camera-source-a ');
    await click(page.container, 'Check');
    expect(fetch).toHaveBeenCalledWith('/web-api/device/mappings/resolve?agentId=floor-source-a&cameraId=camera-source-a', { cache: 'no-store' });
    expect(Array.from(page.container.querySelectorAll('li')).map((row) => row.textContent)).toEqual([
      'connector-active · Status: active',
      'connector-inactive · Status: inactive',
      'connector-unknown · Status: Not set',
    ]);
    expect(page.container.textContent).toContain('Matching connector mappings:');
    expect(page.container.textContent).not.toContain('No connector mappings match');
  } finally { await page.close(); }
});

it('shows the empty state only after a successful empty owner array', async () => {
  resolveBody = { data: [] };
  const page = await mount();
  try {
    expect(page.container.textContent).not.toContain('No connector mappings match');
    await fill(page.container, 'Source camera ID', 'camera-a');
    await click(page.container, 'Check');
    expect(page.container.textContent).toContain('No connector mappings match that floor or camera.');
  } finally { await page.close(); }
});

it.each(['denied', 'transport', 'malformed', 'missing', 'invalid-row'])(
  'clears previous matches and shows a safe error for a %s response',
  async (failure) => {
    const page = await mount();
    try {
      await fill(page.container, 'Floor ID', 'floor-a');
      await click(page.container, 'Check');
      expect(page.container.textContent).toContain('connector-current');
      if (failure === 'denied') resolveStatus = 403;
      if (failure === 'transport') resolveFailure = true;
      if (failure === 'malformed') resolveBody = { data: { allowedDeviceIds: ['stale-object'] } };
      if (failure === 'missing') resolveBody = {};
      if (failure === 'invalid-row') resolveBody = { data: [{ deviceId: '', status: 42 }] };
      await click(page.container, 'Check');
      expect(page.container.textContent).toContain(failure === 'denied'
        ? 'Your account is not allowed to do that.'
        : 'The check could not be run.');
      expect(page.container.textContent).not.toMatch(/connector-current|stale-object|private transport diagnostic|No connector mappings match/);
    } finally { await page.close(); }
  },
);

it('clears a result when its query changes', async () => {
  const page = await mount();
  try {
    await fill(page.container, 'Floor ID', 'floor-a');
    await click(page.container, 'Check');
    await fill(page.container, 'Floor ID', 'floor-b');
    expect(page.container.textContent).not.toContain('connector-current');
  } finally { await page.close(); }
});

it.each([200, 403])('keeps the query fixed during a deferred request and releases it after status %s', async (status) => {
  const page = await mount();
  let complete!: (response: Response) => void;
  const immediateFetch = globalThis.fetch;
  globalThis.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes('/mappings/resolve?')
      ? new Promise<Response>((resolve) => { complete = resolve; })
      : immediateFetch(input, init),
  );
  try {
    await fill(page.container, 'Floor ID', 'floor-a');
    await click(page.container, 'Check');
    const floor = page.container.querySelector<HTMLInputElement>('input[placeholder="Floor ID"]')!;
    const camera = page.container.querySelector<HTMLInputElement>('input[placeholder="Source camera ID"]')!;
    expect(floor.disabled).toBe(true);
    expect(camera.disabled).toBe(true);
    expect(floor.value).toBe('floor-a');
    expect(page.container.textContent).not.toContain('connector-deferred');
    await act(async () => {
      complete({ ok: status === 200, status, text: async () => JSON.stringify({
        data: [{ deviceId: 'connector-deferred', status: 'active' }],
      }) } as Response);
    });
    expect(floor.disabled).toBe(false);
    expect(camera.disabled).toBe(false);
    if (status === 200) expect(page.container.textContent).toContain('connector-deferred');
    else {
      expect(page.container.textContent).toContain('Your account is not allowed to do that.');
      expect(page.container.textContent).not.toContain('connector-deferred');
    }
  } finally { await page.close(); }
});

it('keeps enrollment metadata separate from explicit floor and source-camera mappings', async () => {
  deviceRows = [{ deviceId: 'connector-a', status: 'active' }];
  const page = await mount();
  try {
    expect(page.container.textContent).toContain('they do not create mappings');
    expect(page.container.textContent).toContain('Creating or downloading a package does not connect the box.');
    await fill(page.container, 'Name for this box (required)', 'connector-a');
    await fill(page.container, 'Site it is installed at (optional)', 'site-a');
    await fill(page.container, 'Camera it serves (optional)', 'camera-metadata');
    await click(page.container, 'Add box');
    expect(writes).toEqual([{ url: '/web-api/device/enroll', body: {
      deviceId: 'connector-a', siteId: 'site-a', cameraId: 'camera-metadata',
      status: 'active', mqttIdentityEnabled: true,
    } }]);

    await fill(page.container, 'Floor ID (example: veyviz_mall_floor1)', 'floor-source-a');
    await click(page.container, 'Add');
    await fill(page.container, 'Source camera ID (example: cam-f2-escalator)', 'camera-source-a');
    await click(page.container, 'Add camera');
    expect(writes).toHaveLength(2);
    await fill(page.container, 'Floor ID for this camera (required)', 'floor-source-a');
    await fill(page.container, 'Site (optional)', 'site-a');
    await click(page.container, 'Add camera');
    expect(writes.slice(1)).toEqual([
      { url: '/web-api/device/connector-a/mappings/agents', body: { agentIds: ['floor-source-a'] } },
      { url: '/web-api/device/connector-a/mappings/cameras', body: { cameras: [
        { cameraId: 'camera-source-a', agentId: 'floor-source-a', siteId: 'site-a' },
      ] } },
    ]);
  } finally { await page.close(); }
});

it('preserves Devices access denial without reading mappings', async () => {
  mockPermissions = [];
  const page = await mount();
  try {
    expect(page.container.querySelector('input')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  } finally { await page.close(); }
});
