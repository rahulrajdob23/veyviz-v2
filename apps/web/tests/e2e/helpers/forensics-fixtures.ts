import type { Page } from '@playwright/test';
import type {
  ForensicsSearchRequest,
  ForensicsSearchStatus,
  WatchlistMatch,
  WatchlistPerson,
  WatchlistSummary,
} from '@veyviz/shared';

export function createAccessSummary(permissions: string[]) {
  return {
    principalType: 'user' as const,
    principalIds: ['e2e-admin'],
    roles: ['admin'],
    permissions,
    scopedPermissions: [],
  };
}

export const forensicsAccessSummary = createAccessSummary([
  'forensics.searches.read',
  'forensics.searches.execute',
  'watchlist.people.read',
  'watchlist.people.write',
  'watchlist.people.delete',
  'watchlist.matches.read',
]);

export const watchlistPeople: WatchlistPerson[] = [
  {
    id: 'person-1',
    name: 'Ava Sentinel',
    riskLevel: 'high',
    enabled: true,
    tags: ['vip', 'sensitive'],
    createdAt: '2026-04-17T08:00:00.000Z',
    updatedAt: '2026-04-18T02:10:00.000Z',
    lastSeenAt: '2026-04-18T02:05:00.000Z',
    notes: 'Primary subject for the enterprise forensics regression.',
    similarityThreshold: 0.87,
    photoCount: 2,
    attachments: [
      {
        id: 'ava-face-1',
        url: 'https://cdn.example.test/forensics/ava-face-1.jpg',
        label: 'Primary face',
        uploadedAt: '2026-04-17T08:05:00.000Z',
      },
      {
        id: 'ava-face-2',
        url: 'https://cdn.example.test/forensics/ava-face-2.jpg',
        label: 'Side profile',
        uploadedAt: '2026-04-17T08:06:00.000Z',
      },
    ],
  },
  {
    id: 'person-2',
    name: 'Noah Ledger',
    riskLevel: 'medium',
    enabled: true,
    tags: ['investigation'],
    createdAt: '2026-04-17T09:00:00.000Z',
    updatedAt: '2026-04-18T02:12:00.000Z',
    lastSeenAt: '2026-04-18T01:55:00.000Z',
    notes: 'Second subject to exercise multi-person dispatch and truthfulness.',
    similarityThreshold: 0.81,
    photoCount: 1,
    attachments: [
      {
        id: 'noah-face-1',
        url: 'https://cdn.example.test/forensics/noah-face-1.jpg',
        label: 'Reference face',
        uploadedAt: '2026-04-17T09:05:00.000Z',
      },
    ],
  },
];

export const watchlistMatches: WatchlistMatch[] = [
  {
    id: 'match-1',
    personId: 'person-1',
    cameraId: 'cam-entrance',
    cameraName: 'Entrance Camera',
    site: 'HQ',
    ts: '2026-04-18T02:18:00.000Z',
    similarity: 0.94,
    snapshotUrl: 'https://cdn.example.test/forensics/match-1.jpg',
  },
  {
    id: 'match-2',
    personId: 'person-2',
    cameraId: 'cam-lobby',
    cameraName: 'Lobby Camera',
    site: 'HQ',
    ts: '2026-04-18T01:50:00.000Z',
    similarity: 0.89,
    snapshotUrl: 'https://cdn.example.test/forensics/match-2.jpg',
  },
];

export const watchlistSummary: WatchlistSummary = {
  total: 2,
  active: 2,
  flaggedToday: 2,
};

export function installForensicsBrowserStubs(page: Page) {
  return page.addInitScript(() => {
    class FakeWebSocket {
      static sockets: FakeWebSocket[] = [];
      readyState = 0;
      onopen: ((event: Event) => void) | null = null;
      onclose: ((event: CloseEvent) => void) | null = null;
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;

      constructor() {
        FakeWebSocket.sockets.push(this);
        window.setTimeout(() => {
          this.readyState = 1;
          this.onopen?.(new Event('open'));
        }, 25);
      }

      send() {}

      close() {
        this.readyState = 3;
        this.onclose?.(new CloseEvent('close'));
      }
    }

    (window as Window & typeof globalThis).WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  });
}

export async function mockForensicsApis(
  page: Page,
  options?: {
    accessSummary?: ReturnType<typeof createAccessSummary>;
    watchlistPeople?: WatchlistPerson[];
    watchlistMatches?: WatchlistMatch[];
    watchlistSummary?: WatchlistSummary;
    searchResponse?: ForensicsSearchStatus;
    searchPollResponses?: ForensicsSearchStatus[];
    searchPollFailures?: number;
    startSearchFailure?: {
      status: number;
      body: Record<string, unknown>;
    };
    onStartSearch?: (body: ForensicsSearchRequest) => void;
    onSaveWatchlistPolicy?: (body: Record<string, unknown>) => void;
    onSaveWatchlistPerson?: (body: Record<string, unknown>) => void;
  },
) {
  const pollResponses = options?.searchPollResponses ?? [];
  let pollIndex = 0;
  let pollFailuresRemaining = options?.searchPollFailures ?? 0;

  await page.route('**/web-api/legal/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        productAccessAllowed: true,
        acceptedDocuments: [],
        missingDocuments: [],
        currentRequiredDocuments: [],
      }),
    });
  });

  await page.route('**/web-api/iam/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(options?.accessSummary ?? forensicsAccessSummary),
    });
  });

  await page.route('**/web-api/sites*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'site-1',
            name: 'HQ',
          },
          {
            id: 'site-2',
            name: 'Annex',
          },
        ],
      }),
    });
  });

  await page.route('**/web-api/agents*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [
          {
            id: 'floor-1',
            name: 'Ground Floor Connector',
            siteId: 'site-1',
          },
          {
            id: 'floor-2',
            name: 'Annex Floor',
            siteId: 'site-2',
          },
        ],
      }),
    });
  });

  await page.route('**/web-api/cameras/registry*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'cam-entrance',
            cameraId: 'cam-entrance',
            name: 'Entrance Camera',
            siteId: 'site-1',
            site: 'site-1',
            agentId: 'floor-1',
            floorId: 'floor-1',
            zoneId: 'zone-1',
          },
          {
            id: 'cam-lobby',
            cameraId: 'cam-lobby',
            name: 'Lobby Camera',
            siteId: 'site-1',
            site: 'site-1',
            agentId: 'floor-1',
            floorId: 'floor-1',
            zoneId: 'zone-2',
          },
          {
            id: 'cam-annex',
            cameraId: 'cam-annex',
            name: 'Annex Camera',
            siteId: 'site-2',
            site: 'site-2',
            agentId: 'floor-2',
            floorId: 'floor-2',
            zoneId: 'zone-9',
          },
        ],
      }),
    });
  });

  await page.route('**/web-api/live/cameras*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    });
  });

  await page.route('**/web-api/watchlist/alert-policy', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      options?.onSaveWatchlistPolicy?.(body);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            key: 'watchlist_match',
            label: 'Watchlist match',
            enabled: body.enabled ?? true,
            defaultSeverity: body.defaultSeverity ?? 'high',
            severity: body.severity,
            alertTypeKey: body.alertTypeKey ?? 'watchlist_match',
            notifications: body.notifications ?? {
              whatsapp: [],
              email: [],
            },
            scope: body.scope,
            schedule: body.schedule,
            alertTags: body.alertTags,
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          key: 'watchlist_match',
          label: 'Watchlist match',
          enabled: true,
          defaultSeverity: 'high',
          severity: 'high',
          alertTypeKey: 'watchlist_match',
          notifications: {
            whatsapp: [],
            email: [],
          },
          scope: {
            cameraIds: ['cam-entrance'],
          },
          schedule: {
            timezone: 'Asia/Kolkata',
            windows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '21:00' }],
          },
          alertTags: ['Watchlist'],
        },
      }),
    });
  });

  await page.route('**/web-api/watchlist**', async (route) => {
    if (new URL(route.request().url()).pathname.endsWith('/web-api/watchlist/alert-policy')) {
      await route.fallback();
      return;
    }

    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      options?.onSaveWatchlistPerson?.(body);
      const url = new URL(route.request().url());
      const personId = decodeURIComponent(url.pathname.split('/').pop() ?? 'person-1');
      const basePerson =
        (options?.watchlistPeople ?? watchlistPeople).find((person) => person.id === personId) ??
        watchlistPeople[0];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            ...basePerson,
            ...body,
            id: basePerson.id,
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: options?.watchlistPeople ?? watchlistPeople,
        matches: options?.watchlistMatches ?? watchlistMatches,
        whatsapp: [],
        summary: options?.watchlistSummary ?? watchlistSummary,
      }),
    });
  });

  await page.route('**/web-api/ws-ticket*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ticket: 'forensics-ticket' }),
    });
  });

  await page.route('**/web-api/recordings*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    });
  });

  await page.route('**/web-api/forensics/searches', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback();
      return;
    }

    const body = route.request().postDataJSON() as ForensicsSearchRequest;
    options?.onStartSearch?.(body);
    if (options?.startSearchFailure) {
      await route.fulfill({
        status: options.startSearchFailure.status,
        contentType: 'application/json',
        body: JSON.stringify(options.startSearchFailure.body),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: options?.searchResponse }),
    });
  });

  await page.route('**/web-api/forensics/searches/*', async (route) => {
    if (pollFailuresRemaining > 0) {
      pollFailuresRemaining -= 1;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Mock search status temporarily unavailable.' }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data:
          pollResponses[Math.min(pollIndex, Math.max(pollResponses.length - 1, 0))] ??
          options?.searchResponse,
      }),
    });
    pollIndex += 1;
  });
}
