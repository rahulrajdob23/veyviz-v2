import { expect, test, type Page } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';
import { mockWorkspaceApis, workspaceEventTime } from '@/tests/e2e/helpers/alerts-workspace-fixture';

// Browser contract fixtures only. Owner authorization, atomicity and concurrency require staging proof.
test.use({ serviceWorkers: 'block' });
const eventId = 'event-linked-1';
const incidentId = 'incident-entrance';
const siteId = 'kgf-studio';
const evidence = { snapshotObjectId: 'snapshot-1' };
type Action = 'accept' | 'attend' | 'resolve' | 'verify' | 'reopen';
type TaskState = 'assigned' | 'accepted' | 'attended' | 'resolved' | 'verified';

async function fixture(page: Page) {
  const { user } = await seedLocalSession(page.context(), 'admin');
  await mockWorkspaceApis(page);
  let actor: 'admin' | 'operator' = 'admin';
  let allowed = true;
  let denyCamera = false;
  let conflictNext = false;
  let event = { id: eventId, tenantId: user.tenant, siteId, areaId: 'entrance', rulePackId: 'entry_outside_window',
    cameraId: 'cam-05', title: 'Incident staff response', plainLanguageIssue: 'Review the incident.', limitation: 'Manual staff review.',
    status: 'open', occurredAt: '2026-11-04T00:00:00.000Z', version: 4, i5Managed: true,
    evidenceRefs: evidence, task: { state: 'assigned' as TaskState, assigneeId: 'e2e-admin', assignedBy: 'e2e-admin',
      policyRevision: 'policy-1', cycleId: 'cycle-1', dueAt: '2026-11-05T00:00:00.000Z', resolverId: '' } };
  const calls: Array<{ actor: string; body: Record<string, unknown> }> = [];
  const detailReads: string[] = [];
  const json = (value: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(value) });
  await page.route('**/web-api/iam/me', (route) => {
    const permissions = ['alerts.alerts.read', 'alerts.alerts.write', 'alerts.stats.read', 'topology.sites.read', 'topology.agents.read',
      'topology.cameras.read', 'topology.zones.read', 'ws.tickets.execute', 'camera.streams.read', 'analytics.infrastructure.read',
      ...(allowed ? ['operations.ledger.read', 'operations.events.review'] : [])];
    return route.fulfill(json({ principalType: 'user', principalIds: [actor === 'admin' ? 'e2e-admin' : 'e2e-operator'],
      roles: [actor], scopedPermissions: [], permissions }));
  });
  await page.route('**/web-api/operations-ledger/**', async (route) => {
    const request = route.request(); const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('/v1/incidents/task-context')) {
      const body = request.postDataJSON() as Record<string, unknown>;
      expect(body).toEqual({ incidentId, commandId: expect.any(String) });
      expect(body.commandId).toMatch(/^[0-9a-f-]{36}$/i);
      return route.fulfill(json({ available: true, eventId }));
    }
    if (pathname.endsWith(`/exceptions/${eventId}`)) {
      detailReads.push(pathname);
      return denyCamera || !allowed ? route.fulfill(json({ message: 'Unavailable' }, 403)) : route.fulfill(json(event));
    }
    if (pathname.endsWith(`/v1/events/${eventId}/task-capabilities`)) {
      if (denyCamera || !allowed) return route.fulfill(json({ message: 'Unavailable' }, 403));
      const available: Record<TaskState, Action[]> = { assigned: actor === 'admin' ? ['accept'] : [], accepted: actor === 'admin' ? ['attend'] : [],
        attended: actor === 'admin' ? ['resolve'] : [], resolved: actor === 'operator' ? ['verify', 'reopen'] : ['reopen'],
        verified: actor === 'operator' ? ['reopen'] : [] };
      return route.fulfill(json({ available: true, policyRevision: 'policy-1', actions: available[event.task.state].map((action) => ({ action,
        evidenceRefs: action === 'resolve' || action === 'verify' ? evidence : {} })) }));
    }
    if (pathname.endsWith(`/v1/events/${eventId}/task-action`)) {
      const body = request.postDataJSON() as Record<string, unknown>; calls.push({ actor, body });
      if (conflictNext) { conflictNext = false; event = { ...event, version: event.version + 1,
        task: { ...event.task, state: 'accepted' } }; return route.fulfill(json({ message: 'Version conflict' }, 409)); }
      const transitions: Partial<Record<TaskState, { action: Action; next: TaskState; actor: 'admin' | 'operator' }>> = {
        assigned: { action: 'accept', next: 'accepted', actor: 'admin' }, accepted: { action: 'attend', next: 'attended', actor: 'admin' },
        attended: { action: 'resolve', next: 'resolved', actor: 'admin' }, resolved: { action: 'verify', next: 'verified', actor: 'operator' },
        verified: { action: 'reopen', next: 'assigned', actor: 'operator' },
      };
      const expected = transitions[event.task.state];
      if (!allowed || denyCamera || !expected || expected.actor !== actor || body.action !== expected.action || body.expectedVersion !== event.version ||
          typeof body.commandId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.commandId) ||
          (['resolve', 'verify'].includes(expected.action) && JSON.stringify(body.evidenceRefs) !== JSON.stringify(evidence)) ||
          Object.keys(body).some((key) => !['action', 'commandId', 'expectedVersion', 'evidenceRefs'].includes(key))) {
        return route.fulfill(json({ message: 'Fixture owner refused the command' }, 403));
      }
      event = { ...event, version: event.version + 1, task: { ...event.task, state: expected.next,
        resolverId: expected.action === 'resolve' ? 'e2e-admin' : event.task.resolverId } };
      return route.fulfill(json(event)); // Canned owner-shaped receipt, not evidence of a real owner decision.
    }
    if (pathname.endsWith('/v1/role-queue')) return route.fulfill(json({ available: false, items: [], hasMore: false }));
    return route.fulfill(json([]));
  });
  return { calls, detailReads, get event() { return event; }, setActor(value: 'admin' | 'operator') { actor = value; },
    revoke() { allowed = false; }, denyCamera() { denyCamera = true; }, conflict() { conflictNext = true; } };
}

async function openIncident(page: Page) {
  await page.goto(`/en/alerts?from=${workspaceEventTime - 3_600_000}&to=${workspaceEventTime + 3_600_000}`);
  await page.getByTestId('alert-row-event-entrance').click();
  const inspector = page.getByTestId('alerts-inspector');
  await expect(inspector).toBeVisible();
  await inspector.getByRole('button', { name: 'Open staff response' }).click();
  await expect(page).toHaveURL(new RegExp(`/operations-ledger\\?eventId=${eventId}`));
  await expect(page.getByText('Incident staff response', { exact: true })).toBeVisible();
}

test('incident-linked task displays the owner-shaped action sequence and independent verifier', async ({ page }) => {
  const owner = await fixture(page); await openIncident(page);
  expect(await page.evaluate(async () => (await (await fetch('/api/auth/session')).json()).subject)).toBe('e2e-admin');
  for (const [action, version, state] of [['accept', 4, 'accepted'], ['attend', 5, 'attended'], ['resolve', 6, 'resolved']] as const) {
    await page.getByRole('button', { name: action, exact: true }).click();
    await expect.poll(() => owner.event.version).toBe(version + 1);
    await expect(page.getByText(state, { exact: true })).toBeVisible();
  }
  await seedLocalSession(page.context(), 'operator'); owner.setActor('operator'); await page.reload();
  expect(await page.evaluate(async () => (await (await fetch('/api/auth/session')).json()).subject)).toBe('e2e-operator');
  await expect(page.getByRole('button', { name: 'verify', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'verify', exact: true }).click();
  await expect(page.getByText('verified', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'reopen', exact: true }).click();
  await expect(page.getByText('assigned', { exact: true })).toBeVisible();
  expect(owner.calls.map(({ actor, body }) => ({ actor, action: body.action, version: body.expectedVersion }))).toEqual([
    { actor: 'admin', action: 'accept', version: 4 }, { actor: 'admin', action: 'attend', version: 5 },
    { actor: 'admin', action: 'resolve', version: 6 }, { actor: 'operator', action: 'verify', version: 7 },
    { actor: 'operator', action: 'reopen', version: 8 },
  ]);
  expect(owner.calls[2].body.evidenceRefs).toEqual(evidence); expect(owner.calls[3].body.evidenceRefs).toEqual(evidence);
  expect(new Set(owner.calls.map(({ body }) => body.commandId)).size).toBe(5);
});

test('wrong-camera denial and revoked permission never expose a task action', async ({ page }) => {
  const owner = await fixture(page); owner.denyCamera();
  await page.goto(`/en/operations-ledger?eventId=${eventId}&siteId=${siteId}`);
  await expect(page.getByRole('alert').filter({ hasText: 'Staff response is unavailable.' })).toBeVisible();
  await expect(page.getByText('Incident staff response', { exact: true })).toHaveCount(0); expect(owner.calls).toHaveLength(0);
  owner.revoke(); const prior = owner.detailReads.length;
  const access = page.waitForResponse((response) => response.url().includes('/web-api/iam/me'));
  await page.reload(); await access;
  await expect(page.getByText('Incident staff response', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'accept', exact: true })).toHaveCount(0);
  expect(owner.detailReads).toHaveLength(prior); expect(owner.calls).toHaveLength(0);
});

test('a competing acceptance conflict is shown and never presented as our successful action', async ({ page }) => {
  const owner = await fixture(page); await openIncident(page); owner.conflict();
  await page.getByRole('button', { name: 'accept', exact: true }).click();
  await expect(page.getByText('The task action could not be saved. Check its state before retrying.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry pending accept' })).toHaveCount(0);
  expect(owner.calls).toHaveLength(1); expect(owner.calls[0].body.expectedVersion).toBe(4);
  await expect(page.getByText('accepted', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'attend', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'accept', exact: true })).toHaveCount(0);
  expect(owner.detailReads.length).toBeGreaterThanOrEqual(2);
  expect(owner.event.version).toBe(5); expect(owner.calls).toHaveLength(1);
});
