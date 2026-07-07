import { http, HttpResponse } from 'msw';
import {
  mockAlerts,
  mockAgents,
  mockCameras,
  mockInventoryCameras,
  mockRecordingSegments,
  mockSitesTree,
  mockWatchlistMatches,
  mockWatchlistPeople,
  mockWatchlistSummary,
  mockWhatsappSubscribers,
  mockAlertTypes,
} from './fixtures';

export const handlers = [
  http.get('/api/mock/cameras', () => HttpResponse.json({ items: mockCameras })),
  http.get('/api/mock/alerts', ({ request }) => {
    const url = new URL(request.url);
    const page = Number(url.searchParams.get('page') ?? 1);
    const pageSize = Number(url.searchParams.get('pageSize') ?? 25);
    const start = (page - 1) * pageSize;
    const end = start + pageSize;
    return HttpResponse.json({
      items: mockAlerts.slice(start, end),
      page,
      pageSize,
      total: mockAlerts.length,
    });
  }),
  http.get('/api/mock/recordings', ({ request }) => {
    const url = new URL(request.url);
    const cameraId = url.searchParams.get('cameraId');
    const filtered = cameraId
      ? mockRecordingSegments.filter((segment) => segment.cameraId === cameraId)
      : mockRecordingSegments;
    return HttpResponse.json({
      items: filtered.slice(0, 120).map((segment) => ({
        ...segment,
        signedUrl: undefined,
        signedUrlExp: undefined,
      })),
    });
  }),
  http.get('/api/mock/agents', () => HttpResponse.json({ items: mockAgents })),
  http.get('/api/mock/inventory-cameras', () => HttpResponse.json({ items: mockInventoryCameras })),
  http.get('/api/mock/sites', () => HttpResponse.json({ items: mockSitesTree })),
  http.get('/api/mock/watchlist', () =>
    HttpResponse.json({
      items: mockWatchlistPeople,
      matches: mockWatchlistMatches,
      whatsapp: mockWhatsappSubscribers,
      summary: mockWatchlistSummary,
    }),
  ),
  http.get('/api/mock/alert-types', () => HttpResponse.json({ items: mockAlertTypes })),
  http.post('/api/mock/alert-types', async ({ request }) => {
    const body = await request.json();
    const obj = body as Record<string, unknown>;
    return HttpResponse.json({
      ...obj,
      id: (obj.id as string | undefined) ?? `mock-${Date.now()}`,
    });
  }),
  http.patch('/api/mock/alert-types/:id', async ({ request, params }) => {
    const body = await request.json();
    const obj = body as Record<string, unknown>;
    return HttpResponse.json({ ...obj, id: params.id as string });
  }),
];
