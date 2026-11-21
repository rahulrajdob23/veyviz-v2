const mockTwilioCreate = jest.fn();
const mockSendMail = jest.fn();

jest.mock('twilio', () =>
  jest.fn(() => ({ messages: { create: mockTwilioCreate } })),
);
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail: mockSendMail })),
}));

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import nodemailer from 'nodemailer';
import twilio from 'twilio';
import { DeliveryProviderError, DELIVERY_PROVIDERS } from '@veyviz/shared';
import { ALERT_DELIVERY_PROVIDERS } from './models/delivery-provider';
import { NotificationService } from './notification.service';

describe('NotificationService provider secrets', () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
    delete (global as unknown as { fetch?: unknown }).fetch;
  });

  const configFrom = (values: Record<string, string | undefined>) =>
    ({
      get: (key: string) => values[key],
    }) as never;

  it.each([
    ['invalid JPEG', 'image/jpeg', Buffer.from('not-a-jpeg'), false],
    ['truncated JPEG signature', 'image/jpeg', Buffer.from([0xff, 0xd8]), false],
    ['PNG mislabeled JPEG', 'image/jpeg', Buffer.from([0x89, 0x50, 0x4e, 0x47]), false],
    ['JPEG signature', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0x00]), true],
    ['PNG', 'image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47]), true],
    ['WebP', 'image/webp', Buffer.from('RIFFfixtureWEBP'), true],
  ])('email uses text fallback for %s unless the supported evidence remains attachable', async (_name, contentType, content, attachable) => {
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({
      ok: true, status: 200, headers: { get: (key: string) => key === 'content-type' ? contentType : null },
      arrayBuffer: async () => content,
    }));
    const outbox = { registerAdapter: jest.fn(), enqueueAndSend: jest.fn().mockResolvedValue({}) };
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'disabled' }), outbox as never) as any;
    service.validateSnapshotUrl = jest.fn();
    await service.notify(alertEvent({ snapshotUrl: 'https://storage.googleapis.com/owned-private/snapshot.jpg',
      notifications: { email: ['sink@example.test'] } }));
    expect(outbox.enqueueAndSend).toHaveBeenCalledTimes(1);
    const payload = outbox.enqueueAndSend.mock.calls[0][0].payload;
    if (attachable) expect(payload.attachments).toEqual([expect.objectContaining({
      contentBase64: content.toString('base64'), contentType,
    })]);
    else expect(payload.attachments).toBeUndefined();
    expect(payload.text).not.toContain('owned-private');
    expect(payload.html).not.toContain('owned-private');
  });

  it('Meta retains retryable explicit evidence failure for a malformed JPEG signature', async () => {
    const fetchMock = jest.fn(async () => ({ ok: true, status: 200,
      headers: { get: (key: string) => key === 'content-type' ? 'image/jpeg' : null },
      arrayBuffer: async () => Buffer.from('not-a-jpeg'),
    }));
    (global as unknown as { fetch: unknown }).fetch = fetchMock;
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'meta',
      META_WHATSAPP_TOKEN: 'owned-token', META_PHONE_NUMBER_ID: '1234567890' })) as any;
    service.validateSnapshotUrl = jest.fn();
    await expect(service.createMetaWhatsappAdapter().send({ destination: '10000000000',
      snapshotUrl: 'https://storage.googleapis.com/owned-private/snapshot.jpg' }))
      .rejects.toMatchObject({ retryable: true, acceptanceIndeterminate: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['media', 'messages'] as const)('Meta %s transport failure reflects the message-send stage', async (endpoint) => {
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => { throw new Error('lost response'); });
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'disabled' }));
    await expect((service as unknown as { postMetaWhatsapp: (...args: unknown[]) => Promise<unknown> })
      .postMetaWhatsapp('local-phone', 'local-token', endpoint, {}))
      .rejects.toMatchObject({ retryable: true, acceptanceIndeterminate: endpoint === 'messages' });
  });

  it.each([200, 429, 503])('Meta unreadable HTTP %s response preserves known rejection versus uncertainty', async (status) => {
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({
      ok: status === 200, status, json: async () => { throw new Error('truncated body'); },
    }));
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'disabled' }));
    await expect((service as unknown as { postMetaWhatsapp: (...args: unknown[]) => Promise<unknown> })
      .postMetaWhatsapp('local-phone', 'local-token', 'messages', {}))
      .rejects.toMatchObject({ retryable: true, acceptanceIndeterminate: status === 200 });
  });

  it.each([
    [{ code: 'EAUTH' }, false, false],
    [{ responseCode: 450 }, true, false],
    [{ responseCode: 550 }, false, false],
    [{ code: 'ETIMEDOUT', command: 'CONN' }, true, true],
  ])('SMTP structured rejection or transport evidence is classified safely (%j)', async (error, retryable, acceptanceIndeterminate) => {
    mockSendMail.mockRejectedValueOnce(error);
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'disabled',
      ALERTS_EMAIL_ENABLED: 'true', SMTP_HOST: 'localhost', SMTP_USER: 'local', SMTP_FROM: 'local@example.test' }));
    await expect((service as unknown as { createEmailAdapter: () => { send: (body: unknown) => Promise<unknown> } })
      .createEmailAdapter().send({ to: 'sink@example.test' }))
      .rejects.toMatchObject({ retryable, acceptanceIndeterminate });
  });

  const alertEvent = (overrides: Record<string, unknown> = {}) =>
    ({
      tenantId: 'tenant-a',
      id: 'alert-1',
      deviceId: 'cam-1',
      type: 'crowd_threshold_exceeded',
      category: 'operational',
      severity: 'critical',
      level: 'critical',
      message: 'Crowd threshold exceeded',
      createdAt: '2026-07-04T08:00:00.000Z',
      notifications: {
        whatsapp: ['+919999999999'],
      },
      payload: {
        siteName: 'Kgf Studio',
        cameraName: 'Camera 1',
        zoneName: 'Entrance',
      },
      ...overrides,
    }) as never;

  it.each(['tenant_renamed_type', 'ai_rule_restricted_presence'])('keeps configured %s labels and replay in email and WhatsApp without IDs', (type) => {
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'meta' })) as any;
    const event = alertEvent({ type, message: 'TEST REPLAY — Recorded validation', payload: { cameraName: 'producer spoof', zoneName: 'geometry-token' },
      presentation: { typeLabel: 'Configured <restricted> label', cameraName: 'Lobby & Hall', siteName: 'Site One', testReplay: true } });
    const view = service.createAlertViewModel(event);
    const meta = service.buildMetaWhatsappPayload(event, view, '919999999999');
    expect(meta.eventType).toBe('TEST REPLAY — Configured <restricted> label');
    expect(meta.cameraName).toBe('Lobby & Hall');
    expect(meta.location).toBe('Location unavailable');
    expect(meta.presentation.template.parameters[0]).toBe(meta.eventType);
    expect(view.subject).toMatch(/^TEST REPLAY/);
    const text = service.buildEmailText(view, false), html = service.buildEmailHtml(view, false);
    expect(text).toMatch(/^TEST REPLAY/);
    expect(html).toContain('TEST REPLAY');
    expect(html).toContain('Configured &lt;restricted&gt; label');
    expect(html).toContain('Lobby &amp; Hall');
    expect(text).toContain('https://staging.veyviz.com/en/alerts?alertId=alert-1&siteId=all');
    expect(text).toContain('Asia/Kolkata');
    expect(text + html + JSON.stringify(meta)).not.toMatch(/geometry-token|producer spoof|cam-1/);
  });

  it('captures current rule and drawn-area names separately from inventory zone in the existing delivery snapshot', async () => {
    const outbox = { registerAdapter: jest.fn(), enqueueAndSend: jest.fn().mockResolvedValue({}) };
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'meta' }), outbox as never) as any;
    const presentation = { ruleName: '  rule_code-like  ', drawingAreaName: 'Area-Name_With-Full-Hyphens',
      zoneName: 'Inventory zone', cameraName: '  Camera-Code_Name  ', typeLabel: 'Configured restricted label', testReplay: true };
    const event = alertEvent({ type: 'ai_rule_restricted_presence', presentation });
    await service.notify(event);
    const payload = outbox.enqueueAndSend.mock.calls[0][0].payload;
    expect(payload.presentation).toMatchObject(presentation);
    expect(payload.presentation.template.parameters).toHaveLength(5);
    expect(payload.presentation.template.parameters[0]).toBe('TEST REPLAY — Configured restricted label');
    expect(payload.presentation.template.parameters[2]).toBe(presentation.drawingAreaName);
    // New sends freeze the approved provider contract without changing the operator locale.
    expect(payload.presentation.template).toMatchObject({ name: 'veyviz_alerts_v3', language: 'en_US' });
    expect(payload.presentation.template.parameters).toEqual([
      payload.eventType, payload.cameraName, payload.location, payload.siteName, payload.timestamp,
    ]);
    expect(payload.location).toBe(presentation.drawingAreaName);
    const view = service.createAlertViewModel(event);
    const email = service.buildEmailText(view, false);
    expect(email).toContain('Rule:   rule_code-like  ');
    expect(email).toContain('Detection area: Area-Name_With-Full-Hyphens');
    expect(email).toContain('Zone: Inventory zone');
    const original = JSON.stringify(payload);
    presentation.ruleName = 'Renamed later'; presentation.drawingAreaName = 'Another area'; presentation.zoneName = 'Another inventory zone';
    expect(JSON.stringify(payload)).toBe(original);
  });

  it('does not substitute inventory zone for a missing referenced detection area', async () => {
    const outbox = { registerAdapter: jest.fn(), enqueueAndSend: jest.fn().mockResolvedValue({}) };
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'meta' }), outbox as never) as any;
    const event = alertEvent({ presentation: { zoneName: 'Inventory zone', drawingAreaReferenced: true } });
    await service.notify(event);
    const payload = outbox.enqueueAndSend.mock.calls[0][0].payload;
    expect(payload.location).toBe('Area name unavailable');
    expect(payload.presentation.template.parameters[2]).toBe('Area name unavailable');
    expect(payload.presentation.zoneName).toBe('Inventory zone');
    expect(service.buildEmailText(service.createAlertViewModel(event), false)).toContain('Area name unavailable');
  });

  it.each(['+919999999999', '919999999999', 'whatsapp:+919999999999', '+91 99999 99999'])('captures Operator English existing-template snapshot for address-book contact %s', async (contact) => {
    const outbox = { registerAdapter: jest.fn(), enqueueAndSend: jest.fn().mockResolvedValue({}) };
    const routing = { getSettings: jest.fn().mockResolvedValue({ recipients: [{ channel: 'whatsapp', contact, label: 'Operator', locale: 'en' }] }) };
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'meta' }), outbox as never, routing as never);
    await service.notify(alertEvent({ type: 'ai_rule_restricted_presence', presentation: { typeLabel: 'Configured restricted label', cameraName: 'Authorized camera', testReplay: true } }));
    const captured = outbox.enqueueAndSend.mock.calls[0][0];
    expect(routing.getSettings).toHaveBeenCalledWith('tenant-a');
    expect(captured.recipientLabel).toBe('Operator');
    expect(captured.payload.presentation).toMatchObject({ locale: 'en', testReplay: true, template: { name: 'veyviz_alerts_v3', version: 'v3', language: 'en_US' } });
    expect(captured.payload.presentation.template.parameters).toHaveLength(5);
    expect(captured.payload.presentation.template.parameters[0]).toBe('TEST REPLAY — Configured restricted label');
    expect(captured.payload.presentation.alertUrl).toBe('https://staging.veyviz.com/en/alerts?alertId=alert-1&siteId=all');
    expect(captured.payload.presentation.template.parameters).not.toContain(captured.payload.presentation.alertUrl);
    expect(captured.idempotencyKey).toBe('tenant-a:alerts:alert-1:whatsapp:919999999999');
  });

  // Human instruction: retain Arabic support but do not execute Arabic verification.
  it.skip.each(['+919999999999', '919999999999', 'whatsapp:+919999999999', '+91 99999 99999'])('captures approved Arabic template, recipient locale, ordered params and exact link before enqueue for address-book contact %s', async (contact) => {
    const outbox = { registerAdapter: jest.fn(), enqueueAndSend: jest.fn().mockResolvedValue({}) };
    const routing = { getSettings: jest.fn().mockResolvedValue({ recipients: [{ channel: 'whatsapp', contact, label: 'SOC', locale: 'ar' }] }) };
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'meta',
      ALERTS_WHATSAPP_APPROVED_TEMPLATES: JSON.stringify({ ar: { approved: true, name: 'approved_ar_v3', version: '3',
        bodyParameters: ['eventType', 'cameraName', 'location', 'siteName', 'timestamp', 'alertUrl'] } }),
    }), outbox as never, routing as never);
    await service.notify(alertEvent({ type: 'ai_rule_restricted_presence', presentation: { cameraName: 'Authorized camera', testReplay: true } }));
    const captured = outbox.enqueueAndSend.mock.calls[0][0];
    expect(routing.getSettings).toHaveBeenCalledWith('tenant-a');
    expect(captured.recipientLabel).toBe('SOC');
    expect(captured.payload.presentation).toMatchObject({ locale: 'ar', testReplay: true, template: { name: 'approved_ar_v3', version: '3', language: 'ar' } });
    expect(captured.payload.presentation.template.parameters[0]).toMatch(/^TEST REPLAY/);
    expect(captured.payload.presentation.template.parameters[5]).toBe('https://staging.veyviz.com/ar/alerts?alertId=alert-1&siteId=all');
    expect(captured.idempotencyKey).toBe('tenant-a:alerts:alert-1:whatsapp:919999999999');
  });

  it.skip('reports unavailable Arabic template without sending English or changing legacy English v2', async () => {
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'meta' })) as any;
    const event = alertEvent({ locale: 'ar' });
    const payload = service.buildMetaWhatsappPayload(event, service.createAlertViewModel(event), '919999999999');
    await expect(service.createMetaWhatsappAdapter().send(payload)).rejects.toMatchObject({ retryable: false, message: 'Approved Arabic WhatsApp template unavailable' });
    const english = service.buildMetaWhatsappPayload(event, service.createAlertViewModel(event, 'en'), '919999999999');
    expect(english.presentation.template).toMatchObject({ name: 'veyviz_alerts_v3', language: 'en_US', version: 'v3' });
    expect(english.presentation.template.parameters).toHaveLength(5);
  });

  it('retries the captured existing English template after configuration and labels change', async () => {
    const values = { ALERTS_WHATSAPP_PROVIDER: 'meta', META_WHATSAPP_TOKEN: 'fixture-token', META_PHONE_NUMBER_ID: '1234567890',
      ALERTS_WHATSAPP_APPROVED_TEMPLATES: '',
    };
    const service = new NotificationService(configFrom(values)) as any;
    const event = alertEvent({ snapshotUrl: 'https://example.test/snapshot.jpg', presentation: { typeLabel: 'Original configured label', testReplay: true } });
    const payload = service.buildMetaWhatsappPayload(event, service.createAlertViewModel(event), '919999999999');
    payload.presentation.template = { name: 'veyviz_critical_alert_v2', version: 'v2', language: 'en',
      parameters: [...payload.presentation.template.parameters] };
    const original = JSON.stringify(payload);
    values.ALERTS_WHATSAPP_APPROVED_TEMPLATES = '{}';
    service.fetchSnapshotAttachment = jest.fn().mockResolvedValue({ content: Buffer.from([255, 216, 255]), contentType: 'image/jpeg' });
    service.postMetaWhatsapp = jest.fn().mockResolvedValueOnce({ id: 'media-1' }).mockResolvedValueOnce({ messages: [{ id: 'receipt-1' }] });
    await service.createMetaWhatsappAdapter().send(payload);
    const request = service.postMetaWhatsapp.mock.calls[1][3];
    expect(request.template.name).toBe('veyviz_critical_alert_v2');
    expect(request.template.language.code).toBe('en');
    expect(request.template.components[1].parameters[0].text).toBe('TEST REPLAY — Original configured label');
    expect(request.template.components[1].parameters).toHaveLength(5);
    expect(JSON.stringify(payload)).toBe(original);
  });

  it('sends the approved static v3 contract with an image and exactly Event, Camera, Area, Site, Time', async () => {
    const values = { ALERTS_WHATSAPP_PROVIDER: 'meta', META_WHATSAPP_TOKEN: 'fixture-token', META_PHONE_NUMBER_ID: '1234567890',
      ALERTS_WHATSAPP_APPROVED_TEMPLATES: JSON.stringify({ en: { approved: true, name: 'veyviz_alerts_v3', version: 'v3', language: 'en_US',
        bodyParameters: ['eventType', 'cameraName', 'location', 'siteName', 'timestamp'],
        urlButtonIndex: '0', urlButtonUrl: 'https://staging.veyviz.com/en/alerts' } }),
    };
    const service = new NotificationService(configFrom(values)) as any;
    const event = alertEvent({ snapshotUrl: 'https://example.test/snapshot.jpg' });
    const payload = service.buildMetaWhatsappPayload(event, service.createAlertViewModel(event), '919999999999');
    const frozen = JSON.stringify(payload);
    values.ALERTS_WHATSAPP_APPROVED_TEMPLATES = values.ALERTS_WHATSAPP_APPROVED_TEMPLATES.replace('/en/alerts', '/{{1}}');
    service.fetchSnapshotAttachment = jest.fn().mockResolvedValue({ content: Buffer.from([255, 216, 255]), contentType: 'image/jpeg' });
    service.postMetaWhatsapp = jest.fn().mockResolvedValueOnce({ id: 'media-v3' }).mockResolvedValueOnce({ messages: [{ id: 'receipt-v3' }] });
    await expect(service.createMetaWhatsappAdapter().send(payload)).resolves.toEqual({ providerMessageId: 'receipt-v3' });
    const request = service.postMetaWhatsapp.mock.calls[1][3];
    expect(request.to).toBe(payload.destination);
    expect(request.template).toMatchObject({ name: 'veyviz_alerts_v3', language: { code: 'en_US' } });
    expect(request.template.components[0]).toEqual({ type: 'header', parameters: [{ type: 'image', image: { id: 'media-v3' } }] });
    expect(request.template.components[1].parameters.map(({ text }: { text: string }) => text)).toEqual([
      payload.eventType, payload.cameraName, payload.location, payload.siteName, payload.timestamp,
    ]);
    expect(request.template.components).toHaveLength(2);
    expect(payload.presentation.locale).toBe('en');
    expect(payload.presentation.template.urlButtonUrl).toBe('https://staging.veyviz.com/en/alerts');
    expect(JSON.stringify(payload)).toBe(frozen);
  });

  it('freezes and sends only the approved dynamic URL suffix, including on retry', async () => {
    const values = { ALERTS_WHATSAPP_PROVIDER: 'meta', META_WHATSAPP_TOKEN: 'fixture-token', META_PHONE_NUMBER_ID: '1234567890',
      ALERTS_WHATSAPP_APPROVED_TEMPLATES: JSON.stringify({ en: { approved: true, name: 'veyviz_alerts_v3', version: 'v3', language: 'en_US',
        bodyParameters: ['eventType', 'cameraName', 'location', 'siteName', 'timestamp'],
        urlButtonIndex: '0', urlButtonUrl: 'https://staging.veyviz.com/{{1}}' } }),
    };
    const service = new NotificationService(configFrom(values)) as any;
    const event = alertEvent({ snapshotUrl: 'https://example.test/snapshot.jpg' });
    const payload = service.buildMetaWhatsappPayload(event, service.createAlertViewModel(event), '919999999999');
    expect(payload.presentation.template.urlButtonSuffix).toBe('en/alerts?alertId=alert-1&siteId=all');
    const secondEvent = alertEvent({ id: 'alert-2' });
    const second = service.buildMetaWhatsappPayload(secondEvent, service.createAlertViewModel(secondEvent), '919999999999');
    expect(second.presentation.template.urlButtonSuffix).toBe('en/alerts?alertId=alert-2&siteId=all');
    const frozen = JSON.stringify(payload); values.ALERTS_WHATSAPP_APPROVED_TEMPLATES = '{}';
    service.fetchSnapshotAttachment = jest.fn().mockResolvedValue({ content: Buffer.from([255, 216, 255]), contentType: 'image/jpeg' });
    service.postMetaWhatsapp = jest.fn().mockResolvedValueOnce({ id: 'media-v3' }).mockResolvedValueOnce({ messages: [{ id: 'receipt-v3' }] });
    await service.createMetaWhatsappAdapter().send(payload);
    expect(service.postMetaWhatsapp.mock.calls[1][3].template.components[2]).toEqual({
      type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'en/alerts?alertId=alert-1&siteId=all' }],
    });
    expect(JSON.stringify(payload)).toBe(frozen);
  });

  it.each([
    ['cameras_offline', false, 'cameras-offline.jpg'],
    ['cameras_offline', true, 'alert-snapshot.jpg'],
    ['person_detected', false, undefined],
  ] as const)('uses the offline graphic only as a fallback for %s (%s)', async (type, ownerHasSnapshot, filename) => {
    const service = new NotificationService(configFrom({
      ALERTS_WHATSAPP_PROVIDER: 'meta', META_WHATSAPP_TOKEN: 'fixture-token',
      META_PHONE_NUMBER_ID: '1234567890',
    }), undefined, undefined, {} as never) as any;
    const event = alertEvent({ type });
    const payload = service.buildMetaWhatsappPayload(event, service.createAlertViewModel(event), '919999999999');
    expect(payload.ownerMedia).toBeDefined();
    service.readOwnedNotificationMedia = jest.fn().mockResolvedValue(ownerHasSnapshot
      ? { content: Buffer.from([255, 216, 255]), contentType: 'image/jpeg' }
      : null);
    service.postMetaWhatsapp = jest.fn()
      .mockResolvedValueOnce({ id: 'fixture-media' })
      .mockResolvedValueOnce({ messages: [{ id: 'fixture-message' }] });

    const delivery = service.createMetaWhatsappAdapter().send(JSON.parse(JSON.stringify(payload)));
    if (!filename) {
      await expect(delivery).rejects.toThrow('requires an available JPEG snapshot');
      expect(service.postMetaWhatsapp).not.toHaveBeenCalled();
      return;
    }
    await expect(delivery).resolves.toEqual({ providerMessageId: 'fixture-message' });
    expect(service.readOwnedNotificationMedia).toHaveBeenCalledWith(payload.ownerMedia, 'snapshot', 5 * 1024 * 1024, true);
    const image = service.postMetaWhatsapp.mock.calls[0][3].get('file');
    expect(image).toMatchObject({ name: filename, type: 'image/jpeg' });
    if (!ownerHasSnapshot) expect(image.size).toBeGreaterThan(3);
    expect(service.postMetaWhatsapp.mock.calls[1][3].template).toMatchObject({
      name: 'veyviz_alerts_v3', language: { code: 'en_US' },
      components: [{ type: 'header', parameters: [{ type: 'image', image: { id: 'fixture-media' } }] }, { type: 'body' }],
    });
  });

  it.each(['https://foreign.example/{{1}}', 'https://staging.veyviz.com/other/{{1}}',
    'http://staging.veyviz.com/{{1}}', 'https://staging.veyviz.com/{{1}}/{{1}}'])('rejects an unapproved dynamic URL base %s before provider access', async (urlButtonUrl) => {
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'meta',
      ALERTS_WHATSAPP_APPROVED_TEMPLATES: JSON.stringify({ en: { approved: true, name: 'veyviz_alerts_v3', version: 'v3', language: 'en_US',
        bodyParameters: ['eventType', 'cameraName', 'location', 'siteName', 'timestamp'], urlButtonIndex: '0', urlButtonUrl } }),
    })) as any;
    const event = alertEvent(); const payload = service.buildMetaWhatsappPayload(event, service.createAlertViewModel(event), '919999999999');
    service.postMetaWhatsapp = jest.fn();
    await expect(service.createMetaWhatsappAdapter().send(payload)).rejects.toMatchObject({ retryable: false });
    expect(service.postMetaWhatsapp).not.toHaveBeenCalled();
  });

  it.each(['aisensy', 'meta', 'twilio', 'disabled'])('retains every provider adapter after selecting %s', (provider) => {
    const outbox = { registerAdapter: jest.fn() };
    new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: provider }), outbox as never);
    expect(outbox.registerAdapter.mock.calls.map(([adapter]) => adapter.provider)).toEqual(
      ['smtp', 'aisensy', 'twilio', 'meta'],
    );
  });

  it.each(['createAisensyWhatsappAdapter', 'createTwilioWhatsappAdapter', 'createMetaWhatsappAdapter'])
    ('disabled channel refuses retained %s jobs before any provider I/O', async (method) => {
      const fetchMock = jest.fn();
      global.fetch = fetchMock;
      const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'disabled',
        AISENSY_API_CAMPAIGN_KEY: 'fixture', AISENSY_DRY_RUN: 'false',
        TWILIO_ACCOUNT_SID: 'ACfixture', TWILIO_AUTH_TOKEN: 'fixture',
        META_WHATSAPP_TOKEN: 'fixture', META_PHONE_NUMBER_ID: '123' })) as any;
      await expect(service[method]().send({ to: 'whatsapp:+10000000000', destination: '10000000000' }))
        .rejects.toMatchObject({ message: 'WhatsApp delivery disabled', retryable: false });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(twilio).not.toHaveBeenCalled();
      expect(mockTwilioCreate).not.toHaveBeenCalled();
    });

  it('lazily initializes retained Twilio credentials under a different selected provider', async () => {
    mockTwilioCreate.mockResolvedValue({ sid: 'fixture-receipt' });
    const service = new NotificationService(configFrom({ ALERTS_WHATSAPP_PROVIDER: 'meta',
      TWILIO_ACCOUNT_SID: 'ACfixture', TWILIO_AUTH_TOKEN: 'fixture',
      TWILIO_WHATSAPP_FROM: 'whatsapp:+10000000001' })) as any;
    expect(twilio).not.toHaveBeenCalled();
    const adapter = service.createTwilioWhatsappAdapter();
    await expect(adapter.send({ to: 'whatsapp:+10000000000', body: 'retained original' }))
      .resolves.toEqual({ providerMessageId: 'fixture-receipt' });
    await adapter.send({ to: 'whatsapp:+10000000000', body: 'retained original' });
    expect(twilio).toHaveBeenCalledTimes(1);
    expect(mockTwilioCreate).toHaveBeenCalledWith(expect.objectContaining({ to: 'whatsapp:+10000000000' }));
  });

  it('loads Twilio and SMTP secrets from CSI-mounted files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'alerts-notification-'));
    const twilioTokenFile = join(dir, 'twilio');
    const smtpPasswordFile = join(dir, 'smtp');
    writeFileSync(twilioTokenFile, 'twilio-token-from-file');
    writeFileSync(smtpPasswordFile, 'smtp-password-from-file');

    try {
      new NotificationService({
        get: (key: string) =>
          ({
            ALERTS_TWILIO_ENABLED: 'true',
            TWILIO_ACCOUNT_SID: 'AC1234567890',
            TWILIO_AUTH_TOKEN_FILE: twilioTokenFile,
            TWILIO_WHATSAPP_FROM: 'whatsapp:+15550001111',
            ALERTS_EMAIL_ENABLED: 'true',
            SMTP_HOST: 'smtp.example.com',
            SMTP_PORT: '587',
            SMTP_SECURE: 'false',
            SMTP_USER: 'smtp-user',
            SMTP_PASSWORD_FILE: smtpPasswordFile,
            SMTP_FROM: 'alerts@example.com',
          })[key],
      } as never);

      expect(twilio).toHaveBeenCalledWith(
        'AC1234567890',
        'twilio-token-from-file',
      );
      expect(nodemailer.createTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          auth: {
            user: 'smtp-user',
            pass: 'smtp-password-from-file',
          },
        }),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('includes AiSensy in shared delivery provider enum', () => {
    expect(DELIVERY_PROVIDERS).toContain('aisensy');
    expect(ALERT_DELIVERY_PROVIDERS).toContain('meta');
  });

  it('uploads the JPEG to Meta and sends the image-header template with ordered fields', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'alerts-meta-whatsapp-'));
    const tokenFile = join(dir, 'meta-token');
    const phoneNumberIdFile = join(dir, 'meta-phone-number-id');
    writeFileSync(tokenFile, 'meta-token-one');
    writeFileSync(phoneNumberIdFile, '1338048446065702');
    const snapshotUrl = 'https://staging.veyviz.com/mock/alert.jpg';
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0x00]).buffer;
    const fetchMock = jest.fn(
      async (input: RequestInfo | URL, init: RequestInit) => {
        void init;
        const url = String(input);
        if (url === snapshotUrl) {
          return {
            ok: true,
            status: 200,
            headers: {
              get: (name: string) =>
                name === 'content-type' ? 'image/jpeg' : null,
            },
            arrayBuffer: async () => jpeg,
          } as Response;
        }
        if (url.endsWith('/media')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ id: 'media-123' }),
          } as Response;
        }
        if (url.endsWith('/messages')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ messages: [{ id: 'wamid-123' }] }),
          } as Response;
        }
        throw new Error(`Unexpected mocked URL ${url}`);
      },
    );
    (global as unknown as { fetch: typeof fetch }).fetch =
      fetchMock as typeof fetch;

    try {
      const service = new NotificationService(
        configFrom({
          ALERTS_WHATSAPP_PROVIDER: 'meta',
          META_WHATSAPP_TOKEN_FILE: tokenFile,
          META_PHONE_NUMBER_ID_FILE: phoneNumberIdFile,
        }),
      ) as any;
      service.validateSnapshotUrl = jest.fn();
      const adapter = service.createMetaWhatsappAdapter();
      const payload = {
        destination: '919999999999',
        eventType: 'Restricted zone presence',
        cameraName: 'Camera 7',
        location: 'Parking and Vehicle',
        siteName: 'Gated Community',
        timestamp: '2026-09-28 18:00 IST',
        snapshotUrl,
      };

      const result = await adapter.send(payload);

      expect(result.providerMessageId).toBe('wamid-123');
      expect(fetchMock).toHaveBeenCalledTimes(3);
      const [snapshotRequest, mediaRequest, messageRequest] =
        fetchMock.mock.calls;
      expect(snapshotRequest?.[1]?.redirect).toBe('error');
      expect(String(mediaRequest?.[0])).toBe(
        'https://graph.facebook.com/v26.0/1338048446065702/media',
      );
      expect(mediaRequest?.[1]?.headers).toMatchObject({
        Authorization: 'Bearer meta-token-one',
      });
      const uploadedForm = mediaRequest?.[1]?.body as FormData;
      expect(uploadedForm.get('messaging_product')).toBe('whatsapp');
      expect(uploadedForm.get('type')).toBe('image/jpeg');
      expect(uploadedForm.get('file')).toBeInstanceOf(Blob);
      expect(String(messageRequest?.[0])).toBe(
        'https://graph.facebook.com/v26.0/1338048446065702/messages',
      );
      const messageBody = JSON.parse(String(messageRequest?.[1]?.body));
      expect(messageBody.to).toBe('919999999999');
      expect(messageBody.template.components[0].parameters[0].image.id).toBe(
        'media-123',
      );
      expect(
        messageBody.template.components[1].parameters.map(
          (item: { text: string }) => item.text,
        ),
      ).toEqual([
        'Restricted zone presence',
        'Camera 7',
        'Parking and Vehicle',
        'Gated Community',
        '2026-09-28 18:00 IST',
      ]);

      writeFileSync(tokenFile, 'meta-token-two');
      fetchMock.mockClear();
      await adapter.send(payload);
      expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({
        Authorization: 'Bearer meta-token-two',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed when image uploads are disabled for the image-header template', async () => {
    const fetchMock = jest.fn();
    (global as unknown as { fetch: typeof fetch }).fetch =
      fetchMock as typeof fetch;
    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'meta',
        ATTACH_IMAGE: 'false',
      }),
    ) as any;
    const adapter = service.createMetaWhatsappAdapter();

    await expect(adapter.send({ destination: '919999999999' })).rejects.toThrow(
      'ATTACH_IMAGE=false',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends AiSensy as primary WhatsApp provider without Twilio', async () => {
    const fetchMock = jest.fn(async (url: unknown, init?: unknown) => {
      void url;
      void init;
      return {
        ok: true,
        status: 200,
        json: async () => ({ messageId: 'aisensy-msg-1' }),
      };
    });
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;

    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'false',
        AISENSY_CRITICAL_ALERT_CAMPAIGN: 'veyviz_critical_alert_v1',
      }),
    );

    await service.notify(alertEvent());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockTwilioCreate).not.toHaveBeenCalled();
    const requestInit = fetchMock.mock.calls[0]?.[1] as { body: string };
    const body = JSON.parse(requestInit.body);
    expect(body.apiKey).toBe('campaign-key');
    expect(body.campaignName).toBe('veyviz_critical_alert_v1');
    expect(body.destination).toBe('919999999999');
    expect(body.destination).not.toContain('+');
    expect(body.destination).not.toContain('whatsapp:');
    expect(body.templateParams).toHaveLength(5);
  });

  it('dry-runs AiSensy without calling fetch or Twilio', async () => {
    const fetchMock = jest.fn();
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'true',
      }),
    );

    await service.notify(alertEvent());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockTwilioCreate).not.toHaveBeenCalled();
  });

  it('keeps AiSensy non-2xx failures inside notify and logs safe provider metrics', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({
        message: 'bad phone +919999999999 for key campaign-key',
      }),
    }));
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'false',
      }),
    ) as unknown as {
      notify: NotificationService['notify'];
      logger: { log: jest.Mock; warn: jest.Mock; verbose: jest.Mock };
    };
    service.logger = { log: jest.fn(), warn: jest.fn(), verbose: jest.fn() };

    await expect(service.notify(alertEvent())).resolves.toBeUndefined();

    const warnings = service.logger.warn.mock.calls.flat().join('\n');
    expect(warnings).toContain('"provider":"aisensy"');
    expect(warnings).not.toContain('campaign-key');
    expect(warnings).not.toContain('+919999999999');
    expect(warnings).not.toContain('9999999999');
  });

  it('marks AiSensy adapter retryability by status and network errors', async () => {
    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'false',
      }),
    ) as any;
    const adapter = service.createAisensyWhatsappAdapter(alertEvent()) as {
      send: (payload: Record<string, unknown>) => Promise<unknown>;
    };
    const payload = service.buildAisensyPayload(
      alertEvent(),
      service.createAlertViewModel(alertEvent()),
      'whatsapp:+919999999999',
    );

    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ message: 'bad request' }),
    }));
    await expect(adapter.send(payload)).rejects.toMatchObject({
      retryable: false,
    } satisfies Partial<DeliveryProviderError>);

    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => ({
      ok: false,
      status: 429,
      json: async () => ({ message: 'rate limited' }),
    }));
    await expect(adapter.send(payload)).rejects.toMatchObject({
      retryable: true,
    } satisfies Partial<DeliveryProviderError>);

    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      throw new Error('network down');
    });
    await expect(adapter.send(payload)).rejects.toMatchObject({
      retryable: true,
    } satisfies Partial<DeliveryProviderError>);
  });

  it('skips invalid AiSensy WhatsApp recipients without leaking raw numbers', async () => {
    const fetchMock = jest.fn();
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'false',
      }),
    ) as unknown as {
      notify: NotificationService['notify'];
      logger: { log: jest.Mock; warn: jest.Mock; verbose: jest.Mock };
    };
    service.logger = { log: jest.fn(), warn: jest.fn(), verbose: jest.fn() };

    await service.notify(
      alertEvent({ notifications: { whatsapp: ['bad-number-raw'] } }),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(service.logger.warn.mock.calls.flat().join('\n')).not.toContain(
      'bad-number-raw',
    );
  });

  // The alert is written down before it is notified, so a delivery that cannot
  // even be queued is the whole notification lost. `Promise.allSettled` used to
  // discard that rejection, and `notify` returned as though the message had gone.
  it('records a delivery that could not be queued at all', async () => {
    const deliveryOutbox = {
      registerAdapter: jest.fn(),
      enqueueAndSend: jest.fn(async () => {
        throw new Error('outbox write failed');
      }),
    };
    const service = new (NotificationService as any)(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'true',
      }),
      deliveryOutbox,
    );
    service.logger = {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      verbose: jest.fn(),
    };

    await service.notify(alertEvent());

    expect(deliveryOutbox.enqueueAndSend).toHaveBeenCalled();
    const reported = service.logger.error.mock.calls.flat().join('\n');
    expect(reported).toContain('whatsapp/aisensy');
    expect(reported).toContain('errorType=Error');
    // The number must not ride along into the log line.
    expect(reported).not.toContain('919999999999');
  });

  it('enqueues AiSensy delivery without storing the API key in outbox payload', async () => {
    const deliveryOutbox = {
      registerAdapter: jest.fn(),
      enqueueAndSend: jest.fn(async () => ({ status: 'sent' })),
    };
    const service = new (NotificationService as any)(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'true',
      }),
      deliveryOutbox,
    );

    await service.notify(alertEvent());

    expect(deliveryOutbox.enqueueAndSend).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        provider: 'aisensy',
        channel: 'whatsapp',
        recipient: 'whatsapp:+919999999999',
        idempotencyKey:
          'tenant-a:alerts:alert-1:whatsapp:whatsapp:+919999999999',
        payload: expect.not.objectContaining({
          apiKey: expect.anything(),
        }),
      }),
      expect.objectContaining({
        provider: 'aisensy',
        channel: 'whatsapp',
      }),
    );
  });

  it('keeps Twilio available when explicitly selected', async () => {
    mockTwilioCreate.mockResolvedValue({ sid: 'SM123' });
    const fetchMock = jest.fn();
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'twilio',
        ALERTS_TWILIO_ENABLED: 'true',
        TWILIO_ACCOUNT_SID: 'AC1234567890',
        TWILIO_AUTH_TOKEN: 'twilio-token',
        TWILIO_WHATSAPP_FROM: 'whatsapp:+15550001111',
      }),
    );

    await service.notify(alertEvent());

    expect(mockTwilioCreate).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('enqueues alert email delivery through the durable delivery outbox with tenant idempotency', async () => {
    const deliveryOutbox = {
      registerAdapter: jest.fn(),
      enqueueAndSend: jest.fn(async () => ({
        status: 'sent',
        providerMessageId: 'smtp-alert-1',
      })),
    };
    const service = new (NotificationService as any)(
      {
        get: (key: string) =>
          ({
            ALERTS_EMAIL_ENABLED: 'true',
            SMTP_HOST: 'smtp.example.com',
            SMTP_PORT: '587',
            SMTP_SECURE: 'false',
            SMTP_USER: 'smtp-user',
            SMTP_PASS: 'smtp-pass',
            SMTP_FROM: 'alerts@example.com',
          })[key],
      },
      deliveryOutbox,
    );

    await service.notify({
      tenantId: 'tenant-a',
      id: 'alert-1',
      deviceId: 'cam-1',
      type: 'motion',
      category: 'operational',
      severity: 'high',
      level: 'critical',
      message: 'Motion detected',
      createdAt: '2026-07-04T08:00:00.000Z',
      notifications: {
        email: ['ops@example.com'],
      },
      payload: {},
    });

    expect(deliveryOutbox.enqueueAndSend).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
        recipient: 'ops@example.com',
        channel: 'email',
        provider: 'smtp',
        idempotencyKey: 'tenant-a:alerts:alert-1:email:ops@example.com',
      }),
      expect.objectContaining({
        channel: 'email',
        provider: 'smtp',
      }),
    );
  });

  it('uses tenant-scoped idempotency keys for identical alert recipients in different tenants', async () => {
    const deliveryOutbox = {
      registerAdapter: jest.fn(),
      enqueueAndSend: jest.fn(async () => ({ status: 'sent' })),
    };
    const service = new (NotificationService as any)(
      {
        get: (key: string) =>
          ({
            ALERTS_EMAIL_ENABLED: 'true',
            SMTP_HOST: 'smtp.example.com',
            SMTP_PORT: '587',
            SMTP_SECURE: 'false',
            SMTP_USER: 'smtp-user',
            SMTP_PASS: 'smtp-pass',
            SMTP_FROM: 'alerts@example.com',
          })[key],
      },
      deliveryOutbox,
    );

    const baseAlert = {
      id: 'alert-1',
      deviceId: 'cam-1',
      type: 'motion',
      category: 'operational',
      severity: 'high',
      level: 'critical',
      message: 'Motion detected',
      createdAt: '2026-07-04T08:00:00.000Z',
      notifications: {
        email: ['ops@example.com'],
      },
      payload: {},
    };

    await service.notify({ ...baseAlert, tenantId: 'tenant-a' });
    await service.notify({ ...baseAlert, tenantId: 'tenant-b' });

    expect(deliveryOutbox.enqueueAndSend).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        tenantId: 'tenant-a',
        idempotencyKey: 'tenant-a:alerts:alert-1:email:ops@example.com',
      }),
      expect.any(Object),
    );
    expect(deliveryOutbox.enqueueAndSend).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        tenantId: 'tenant-b',
        idempotencyKey: 'tenant-b:alerts:alert-1:email:ops@example.com',
      }),
      expect.any(Object),
    );
  });

  it('persists the configured recipient label snapshot with the delivery job', async () => {
    const deliveryOutbox = {
      registerAdapter: jest.fn(),
      enqueueAndSend: jest.fn().mockResolvedValue({ status: 'queued' }),
    };
    const routing = {
      getSettings: jest.fn().mockResolvedValue({
        recipients: [
          {
            id: 'security-manager',
            label: 'Rahul, Security Manager',
            contact: 'ops@example.com',
            channel: 'email',
          },
        ],
      }),
    };
    const service = new NotificationService(
      configFrom({
        ALERTS_EMAIL_ENABLED: 'true',
        SMTP_HOST: 'smtp.example.com',
      }),
      deliveryOutbox as never,
      routing as never,
    );

    await service.notify(
      alertEvent({
        tenantId: 'tenant-a',
        notifications: { email: ['ops@example.com'] },
      }),
    );

    expect(deliveryOutbox.enqueueAndSend).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        recipientLabel: 'Rahul, Security Manager',
      }),
      expect.any(Object),
    );
  });

  it('fails closed in production instead of bypassing a missing durable outbox', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const fetchMock = jest.fn();
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
    try {
      const service = new NotificationService(
        configFrom({
          ALERTS_WHATSAPP_PROVIDER: 'aisensy',
          AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
          AISENSY_DRY_RUN: 'false',
        }),
      );

      await expect(service.notify(alertEvent())).resolves.toBeUndefined();

      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockTwilioCreate).not.toHaveBeenCalled();
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });

  it('emits tenant-safe delivery failure metric events for provider failures', async () => {
    mockTwilioCreate.mockRejectedValue(
      new Error('twilio token for +15550002222 failed'),
    );
    mockSendMail.mockRejectedValue(
      new Error('smtp password for ops@example.com failed'),
    );
    const service = new NotificationService({
      get: (key: string) =>
        ({
          ALERTS_TWILIO_ENABLED: 'true',
          TWILIO_ACCOUNT_SID: 'AC1234567890',
          TWILIO_AUTH_TOKEN: 'twilio-token',
          TWILIO_WHATSAPP_FROM: 'whatsapp:+15550001111',
          ALERTS_EMAIL_ENABLED: 'true',
          SMTP_HOST: 'smtp.example.com',
          SMTP_PORT: '587',
          SMTP_SECURE: 'false',
          SMTP_USER: 'smtp-user',
          SMTP_PASS: 'smtp-pass',
          SMTP_FROM: 'alerts@example.com',
        })[key],
    } as never) as unknown as {
      notify: NotificationService['notify'];
      logger: { log: jest.Mock; warn: jest.Mock; verbose: jest.Mock };
    };
    service.logger = {
      log: jest.fn(),
      warn: jest.fn(),
      verbose: jest.fn(),
    };

    await service.notify({
      id: 'alert-1',
      type: 'queue_threshold',
      severity: 'high',
      deviceId: 'cam-1',
      createdAt: new Date().toISOString(),
      notifications: {
        whatsapp: ['+15550002222'],
        email: ['ops@example.com'],
      },
      payload: {},
    } as never);

    const warnings = service.logger.warn.mock.calls.flat().join('\n');
    expect(warnings).toContain('notification_delivery_failures_total');
    expect(warnings).toContain('"channel":"whatsapp"');
    expect(warnings).toContain('"channel":"email"');
    expect(warnings).toContain('"correlationId":"alert-1"');
    expect(warnings).not.toContain('+15550002222');
    expect(warnings).not.toContain('ops@example.com');
    expect(warnings).not.toContain('twilio token');
    expect(warnings).not.toContain('smtp password');
  });

  it('does not enqueue channels outside explicit notifyOnSeverities policy', async () => {
    const service = new NotificationService({
      get: (key: string) =>
        ({
          ALERTS_EMAIL_ENABLED: 'true',
          SMTP_HOST: 'smtp.example.com',
          SMTP_FROM: 'alerts@example.com',
        })[key],
    } as never) as unknown as {
      notify: NotificationService['notify'];
      logger: { verbose: jest.Mock };
    };
    service.logger = { verbose: jest.fn() };

    await service.notify({
      id: 'alert-policy-1',
      type: 'intrusion',
      severity: 'medium',
      deviceId: 'cam-1',
      createdAt: new Date().toISOString(),
      notifications: {
        email: ['ops@example.com'],
        notifyOnSeverities: ['high', 'critical'],
      },
      payload: {},
    } as never);

    expect(mockSendMail).not.toHaveBeenCalled();
    expect(service.logger.verbose).toHaveBeenCalledWith(
      expect.stringContaining('skipped by explicit severity policy'),
    );
  });
});
