import { expect, test } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';
import { createAccessSummary, mockForensicsApis, watchlistPeople } from '@/tests/e2e/helpers/forensics-fixtures';

test.use({ serviceWorkers: 'block' });

test.describe('Watchlist responsive workspace', () => {
  test('keeps failed match evidence behind the authenticated alert proxy', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockForensicsApis(page, {
      watchlistMatches: [
        {
          id: 'alert-private',
          alertId: 'alert-private',
          personId: 'person-1',
          cameraId: 'site-camera-1',
          cameraName: 'Entrance',
          site: 'HQ',
          ts: '2026-04-18T02:18:00.000Z',
          similarity: 0.94,
          snapshotUrl: 'https://private-evidence.example.test/forbidden-direct-read.jpg',
        },
      ],
    });
    const directRequests: string[] = [];
    await page.route('https://private-evidence.example.test/**', async (route) => {
      directRequests.push(route.request().url());
      await route.abort();
    });
    await page.route('**/web-api/media/alerts/alert-private/preview', (route) =>
      route.fulfill({ status: 403, body: '' }),
    );
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/watchlist');
    await page.getByTestId('watchlist-match-row-alert-private').click();
    await expect(page.getByTestId('watchlist-match-context')).toBeVisible();
    await expect(page.getByTestId('watchlist-match-evidence-image')).toHaveCount(0);
    await expect(page.locator('a[href*="private-evidence.example.test"]')).toHaveCount(0);
    expect(directRequests).toEqual([]);
  });

  test('keeps people and recent matches as the permanent desktop focus', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/watchlist', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { name: 'Watchlist', exact: true })).toBeVisible();
    await expect(page.getByTestId('watchlist-people-section')).toBeVisible();
    await expect(page.getByTestId('watchlist-matches-section')).toBeVisible();
    await expect(page.getByTestId('watchlist-permanent-person-panel')).toHaveCount(0);
  });

  test('opens person context as desktop popup and routes to Forensics with the person selected', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/watchlist', { waitUntil: 'domcontentloaded' });
    await page
      .getByTestId('watchlist-person-row-person-1')
      .getByRole('button', { name: 'More about Ava Sentinel' })
      .click();

    await expect(page.getByTestId('watchlist-person-context')).toBeVisible();
    await expect(page.getByTestId('watchlist-person-context')).toHaveAttribute(
      'data-layout',
      'desktop-dialog',
    );
    await expect(page.getByTestId('watchlist-person-context')).toContainText('Ava Sentinel');
    await expect(page.getByRole('button', { name: 'View Profile' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remove from watchlist' })).toBeVisible();

    await page.getByTestId('watchlist-person-run-forensics').click();
    await expect(page).toHaveURL(/\/forensics\?personId=person-1$/);
    await expect(page.getByTestId('forensics-selected-person-person-1')).toBeVisible();
  });

  test('person selection filters Recent Matches without opening duplicate Person Details', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockForensicsApis(page, {
      watchlistMatches: [
        {
          id: 'alert-watchlist-1',
          alertId: 'alert-watchlist-1',
          personId: 'person-1',
          cameraId: 'cam-entrance',
          cameraName: 'Entrance Camera',
          site: 'HQ Entrance',
          ts: '2026-04-18T02:18:00.000Z',
          similarity: 0.94,
        },
        {
          id: 'alert-watchlist-2',
          personId: 'person-1',
          cameraId: 'cam-lobby',
          cameraName: 'Lobby Camera',
          site: 'HQ Lobby',
          ts: '2026-04-18T02:12:00.000Z',
          similarity: 0.91,
        },
      ],
    });
    await page.route('**/web-api/media/alerts/alert-watchlist-1/preview', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
          'base64',
        ),
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/watchlist', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('watchlist-person-row-person-1').click();

    await expect(page.getByTestId('watchlist-person-context')).toHaveCount(0);
    await expect(page.getByTestId('watchlist-match-row-alert-watchlist-1')).toContainText(
      'Entrance Camera',
    );
    await page.getByTestId('watchlist-match-row-alert-watchlist-1').click();

    await expect(page.getByTestId('watchlist-match-context')).toBeVisible();
    await expect(page.getByTestId('watchlist-match-context')).toContainText('Entrance Camera');
    await expect(page.getByTestId('watchlist-match-evidence-image')).toHaveAttribute(
      'src',
      '/web-api/media/alerts/alert-watchlist-1/preview',
    );
    await expect(
      page.getByRole('link', { name: 'Open the alert for this sighting' }),
    ).toHaveAttribute('href', /\/alerts\?alertId=alert-watchlist-1$/);
  });

  test('keeps alert policy reachable when no people are configured', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockForensicsApis(page, {
      accessSummary: createAccessSummary(['watchlist.people.read', 'watchlist.alerting.configure']),
      watchlistPeople: [],
      watchlistMatches: [],
      watchlistSummary: {
        total: 0,
        active: 0,
        flaggedToday: 0,
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/watchlist', { waitUntil: 'domcontentloaded' });

    await expect(page.getByTestId('watchlist-alert-policy-entry')).toBeVisible();
    await page.getByTestId('watchlist-alert-policy-entry').click();
    await expect(page.getByRole('heading', { name: 'Watchlist alert settings' })).toBeVisible();
  });

  test('saves global watchlist policy scope, schedule, alert type, and tags', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const savedPolicies: Record<string, unknown>[] = [];
    await mockForensicsApis(page, {
      accessSummary: createAccessSummary(['watchlist.people.read', 'watchlist.alerting.configure']),
      watchlistPeople: [],
      watchlistMatches: [],
      watchlistSummary: {
        total: 0,
        active: 0,
        flaggedToday: 0,
      },
      onSaveWatchlistPolicy: (body) => savedPolicies.push(body),
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/watchlist', { waitUntil: 'domcontentloaded' });

    await page.getByTestId('watchlist-alert-policy-entry').click();
    await expect(page.getByRole('heading', { name: 'Watchlist alert settings' })).toBeVisible();
    await page.getByLabel('Alert type').fill('watchlist_face');
    await page
      .getByTestId('watchlist-policy-scope')
      .getByRole('button', { name: 'Edit scope' })
      .click();
    const scopeDialog = page.getByRole('dialog', { name: 'Alert scope' });
    await expect(scopeDialog).toBeVisible();
    await scopeDialog.getByText('HQ').click();
    await scopeDialog.getByText('Ground Floor Connector').click();
    const entranceCamera = scopeDialog.getByRole('button', { name: /Entrance Camera/ });
    await expect(entranceCamera.locator('input[type="checkbox"]')).toBeChecked();
    await scopeDialog.getByRole('button', { name: 'Save scope' }).click();
    await expect(page.getByTestId('watchlist-policy-scope')).toContainText('1 site');
    await expect(page.getByTestId('watchlist-policy-scope')).toContainText('1 floor');
    await expect(page.getByTestId('watchlist-policy-scope')).toContainText('1 camera');
    await page.getByLabel('Time zone').fill('Asia/Kolkata');
    await page
      .getByTestId('watchlist-policy-days')
      .getByRole('button', { name: 'Saturday' })
      .click();
    await page.getByTestId('watchlist-policy-days').getByRole('button', { name: 'Sunday' }).click();
    await page.getByTestId('watchlist-policy-days').getByRole('button', { name: 'Monday' }).click();
    await page.getByLabel('From').fill('09:30');
    await page.getByLabel('Until').fill('21:15');
    await page.getByLabel('Labels to add to each alert').fill('VIP entrance, After hours');
    await page.getByRole('button', { name: 'Save these settings' }).click();

    await expect.poll(() => savedPolicies.length).toBe(1);
    expect(savedPolicies[0]).toMatchObject({
      alertTypeKey: 'watchlist_face',
      defaultSeverity: 'high',
      severity: 'high',
      scope: {
        siteIds: ['site-1'],
        agentIds: ['floor-1'],
        cameraIds: ['cam-entrance'],
      },
      schedule: {
        timezone: 'Asia/Kolkata',
        windows: [{ days: [2, 3, 4, 5, 6, 0], start: '09:30', end: '21:15' }],
      },
      alertTags: ['VIP entrance', 'After hours'],
    });
  });

  test('prunes hidden camera scope when parent hierarchy changes', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const savedPolicies: Record<string, unknown>[] = [];
    await mockForensicsApis(page, {
      accessSummary: createAccessSummary(['watchlist.people.read', 'watchlist.alerting.configure']),
      watchlistPeople: [],
      watchlistMatches: [],
      watchlistSummary: {
        total: 0,
        active: 0,
        flaggedToday: 0,
      },
      onSaveWatchlistPolicy: (body) => savedPolicies.push(body),
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/watchlist', { waitUntil: 'domcontentloaded' });

    await page.getByTestId('watchlist-alert-policy-entry').click();
    await page
      .getByTestId('watchlist-policy-scope')
      .getByRole('button', { name: 'Edit scope' })
      .click();
    const scopeDialog = page.getByRole('dialog', { name: 'Alert scope' });
    await expect(scopeDialog).toBeVisible();
    await scopeDialog.getByRole('button', { name: 'HQ', exact: true }).click();
    await scopeDialog.getByRole('button', { name: /Ground Floor Connector/ }).click();
    await scopeDialog.getByRole('button', { name: 'Annex', exact: true }).click();
    await scopeDialog.getByRole('button', { name: /Annex Floor/ }).click();
    await scopeDialog.getByRole('button', { name: 'HQ', exact: true }).click();
    await scopeDialog.getByRole('button', { name: 'Save scope' }).click();
    await expect(page.getByTestId('watchlist-policy-scope')).toContainText('1 site');
    await expect(page.getByTestId('watchlist-policy-scope')).toContainText('1 floor');
    await expect(page.getByTestId('watchlist-policy-scope')).not.toContainText('1 camera');

    await page.getByRole('button', { name: 'Save these settings' }).click();

    await expect.poll(() => savedPolicies.length).toBe(1);
    const scope = savedPolicies[0].scope as {
      siteIds?: string[];
      agentIds?: string[];
      cameraIds?: string[];
    };
    expect(scope.siteIds).toEqual(['site-2']);
    expect(scope.agentIds).toEqual(['floor-2']);
    expect(scope.cameraIds).toBeUndefined();
  });

  test('saves person-specific watchlist policy overrides from the editor', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const savedPeople: Record<string, unknown>[] = [];
    await mockForensicsApis(page, {
      accessSummary: createAccessSummary([
        'watchlist.people.read',
        'watchlist.people.write',
        'watchlist.people.delete',
        'watchlist.matches.read',
        'watchlist.alerting.configure',
      ]),
      onSaveWatchlistPerson: (body) => savedPeople.push(body),
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/watchlist', { waitUntil: 'domcontentloaded' });
    await page
      .getByTestId('watchlist-person-row-person-1')
      .getByRole('button', { name: 'More about Ava Sentinel' })
      .click();
    await page.getByRole('button', { name: 'Edit details' }).click();

    await expect(page.getByRole('heading', { name: 'Edit this person' })).toBeVisible();
    await expect(page.getByText('Person alert policy')).toBeVisible();
    await expect(
      page.getByText('Use this only when one person needs different alert behavior'),
    ).toBeVisible();
    await page.getByRole('switch', { name: 'Use person-specific alert policy' }).click();
    await expect(
      page.getByText('When off, this person follows the global watchlist policy'),
    ).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Enable alerts for this person' })).toBeVisible();
    await expect(page.getByText("Turn this off to suppress this person's alerts")).toBeVisible();
    await page.getByLabel('Policy alert type').fill('watchlist_face');
    await page
      .getByTestId('watchlist-person-policy-scope')
      .getByRole('button', { name: 'Edit scope' })
      .click();
    const scopeDialog = page.getByRole('dialog', { name: 'Alert scope' });
    await expect(scopeDialog).toBeVisible();
    await scopeDialog.getByText('HQ').click();
    await scopeDialog.getByText('Ground Floor Connector').click();
    await scopeDialog.getByText('Lobby Camera').click();
    await scopeDialog.getByRole('button', { name: 'Save scope' }).click();
    await page
      .getByTestId('watchlist-person-policy-days')
      .getByRole('button', { name: 'Sunday' })
      .click();
    await page.getByLabel('Policy timezone').fill('Asia/Kolkata');
    await page.getByLabel('Policy start time').fill('20:00');
    await page.getByLabel('Policy end time').fill('23:59');
    await page.getByLabel('Policy alert tags').fill('VIP entrance, High risk');
    await page.getByRole('button', { name: 'Save changes' }).click();

    await expect.poll(() => savedPeople.length).toBe(1);
    expect(savedPeople[0]).toMatchObject({
      alertPolicy: {
        enabled: true,
        alertTypeKey: 'watchlist_face',
        severity: 'high',
        scope: {
          siteIds: ['site-1'],
          agentIds: ['floor-1'],
          cameraIds: ['cam-lobby'],
        },
        schedule: {
          timezone: 'Asia/Kolkata',
          windows: [{ days: [1, 2, 3, 4, 5, 6], start: '20:00', end: '23:59' }],
        },
        alertTags: ['VIP entrance', 'High risk'],
      },
    });
  });

  test('keeps the person cutoff and alert switches through refresh, save and reopen', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const people = watchlistPeople.map((person) => ({ ...person }));
    const savedPeople: Record<string, unknown>[] = [];
    await mockForensicsApis(page, {
      watchlistPeople: people,
      onSaveWatchlistPerson: (body) => {
        savedPeople.push(body);
        Object.assign(people[0], body, { similarityThresholdSource: 'person' });
      },
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/watchlist');
    const personRow = page.getByTestId('watchlist-person-row-person-1');
    const openEditor = async () => {
      await personRow.getByRole('button', { name: 'More about Ava Sentinel' }).click();
      await page.getByRole('button', { name: 'Edit details' }).click();
    };
    await openEditor();
    const policy = page.getByRole('switch', { name: 'Use person-specific alert policy' });
    const alerts = page.getByRole('switch', { name: 'Enable alerts for this person' });
    const cutoff = page.getByLabel('Custom similarity threshold');
    await policy.click();
    await alerts.click();
    await page.getByLabel('Match threshold policy').click();
    await page.getByRole('option', { name: 'Use custom person threshold' }).click();
    await cutoff.fill('0.80');

    people[0].name = 'Server update during edit';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(personRow).toContainText('Server update during edit');
    await expect(policy).toBeChecked();
    await expect(alerts).not.toBeChecked();
    await expect(cutoff).toHaveValue('0.80');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect.poll(() => savedPeople.length).toBe(1);
    expect(savedPeople[0]).toMatchObject({
      similarityThreshold: 0.8, alertPolicy: { enabled: false },
    });
    await page.getByRole('button', { name: 'Edit details' }).click();
    await expect(policy).toBeChecked();
    await expect(alerts).not.toBeChecked();
    await expect(cutoff).toHaveValue('0.80');
  });

  test('opens match context as desktop drawer and routes to Forensics from the match', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/watchlist', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('watchlist-match-row-match-1').click();

    await expect(page.getByTestId('watchlist-match-context')).toBeVisible();
    await expect(page.getByTestId('watchlist-match-context')).toHaveAttribute(
      'data-layout',
      'desktop-drawer',
    );
    await expect(page.getByTestId('watchlist-match-context')).toContainText('Entrance Camera');
    await expect(page.getByRole('button', { name: 'Add to Investigation' })).toHaveCount(0);

    await page.getByTestId('watchlist-match-run-forensics').click();
    await expect(page).toHaveURL(/\/forensics\?personId=person-1$/);
    await expect(page.getByTestId('forensics-selected-person-person-1')).toBeVisible();
  });

  test('opens personId deep links as contextual person details without restoring a permanent panel', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/watchlist?personId=person-2', {
      waitUntil: 'domcontentloaded',
    });

    await expect(page.getByTestId('watchlist-people-section')).toBeVisible();
    await expect(page.getByTestId('watchlist-matches-section')).toBeVisible();
    await expect(page.getByTestId('watchlist-permanent-person-panel')).toHaveCount(0);
    await expect(page.getByTestId('watchlist-person-context')).toBeVisible();
    await expect(page.getByTestId('watchlist-person-context')).toContainText('Noah Ledger');
  });

  test('uses tablet bottom sheets while keeping people and matches stacked', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/watchlist', { waitUntil: 'domcontentloaded' });

    await expect(page.getByTestId('watchlist-people-section')).toBeVisible();
    await expect(page.getByTestId('watchlist-matches-section')).toBeVisible();
    await page
      .getByTestId('watchlist-person-row-person-1')
      .getByRole('button', { name: 'More about Ava Sentinel' })
      .click();
    await expect(page.getByTestId('watchlist-person-context')).toHaveAttribute(
      'data-layout',
      'bottom-sheet',
    );
  });

  test('uses bottom sheets for person and match context on mobile PWA view', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/watchlist', { waitUntil: 'domcontentloaded' });

    await page
      .getByTestId('watchlist-person-row-person-1')
      .getByRole('button', { name: 'More about Ava Sentinel' })
      .click();
    await expect(page.getByTestId('watchlist-person-context')).toHaveAttribute(
      'data-layout',
      'bottom-sheet',
    );
    await page.getByRole('button', { name: 'Close' }).click();

    await page.getByTestId('watchlist-match-row-match-1').click();
    await expect(page.getByTestId('watchlist-match-context')).toHaveAttribute(
      'data-layout',
      'bottom-sheet',
    );
  });
});
