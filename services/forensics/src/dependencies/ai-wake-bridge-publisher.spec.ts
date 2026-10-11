import { publishAiWakeToBridge } from './ai-wake-bridge-publisher';

describe('AI wake fixed bridge publisher', () => {
  const original = { ...process.env };
  const notice = () => ({
    schemaVersion: 'veyviz.ai-wake.v1',
    kind: 'ai.jobs.available',
    noticeId: 'v41_publisher_notice',
    tenantId: 'tenant-a',
    connectorAgentId: 'agent-a',
    serviceClientId: 'client-a',
    associationVersion: 1,
    createdAt: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  const envelope = () => ({
    tenantId: 'tenant-a',
    topic: 'tenants/tenant-a/agents/agent-a/ai-notices/client-a',
    notice: notice(),
  });
  beforeEach(() => {
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud';
    process.env.FORENSICS_AI_INBOX_ENABLED = '1';
    process.env.MQTT_BRIDGE_INTERNAL_BASE = 'http://mqtt-bridge:4000';
    process.env.MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN = 'v41_publisher_private';
    delete process.env.MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE;
  });
  it('publishes MQTT wakes by default in on-premise mode without the optional inbox flag', async () => {
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'on_premise';
    process.env.FORENSICS_AI_INBOX_ENABLED = '0';
    const fetcher = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, noticeId: 'v41_publisher_notice' })),
    );
    await expect(publishAiWakeToBridge('tenant-a', envelope(), fetcher)).resolves.toMatchObject({
      data: { accepted: true, noticeId: 'v41_publisher_notice' },
    });
  });
  afterEach(() => {
    process.env = { ...original };
  });
  it('publishes only to the fixed bridge and requires matching acknowledgement', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ accepted: true, noticeId: 'v41_publisher_notice' })),
      );
    const payload = envelope();
    await expect(publishAiWakeToBridge('tenant-a', payload, fetcher)).resolves.toEqual({
      data: { accepted: true, noticeId: 'v41_publisher_notice' },
    });
    expect(fetcher).toHaveBeenCalledWith(
      'http://mqtt-bridge:4000/bridge/ai-notices',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        body: expect.any(String),
        headers: {
          'content-type': 'application/json',
          'x-internal-token': 'v41_publisher_private',
        },
        signal: expect.any(AbortSignal),
      }),
    );
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual(payload);
  });
  it('rejects wrong tenant, topic, expired notice, payload credentials and unknown envelope fields before network', async () => {
    const fetcher = jest.fn();
    for (const payload of [
      { ...envelope(), tenantId: 'tenant-b' },
      { ...envelope(), topic: 'other' },
      {
        ...envelope(),
        notice: { ...notice(), expiresAt: new Date(Date.now() - 500).toISOString() },
      },
      { ...envelope(), notice: { ...notice(), token: 'secret' } },
      { ...envelope(), url: 'https://other' },
    ]) {
      await expect(publishAiWakeToBridge('tenant-a', payload, fetcher)).rejects.toThrow();
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('fails closed when disabled, unapproved target or dedicated credential missing', async () => {
    const fetcher = jest.fn();
    process.env.FORENSICS_AI_INBOX_ENABLED = '0';
    await expect(publishAiWakeToBridge('tenant-a', envelope(), fetcher)).rejects.toThrow(
      'disabled',
    );
    process.env.FORENSICS_AI_INBOX_ENABLED = '1';
    process.env.MQTT_BRIDGE_INTERNAL_BASE = 'http://mqtt-bridge:4000@other';
    await expect(publishAiWakeToBridge('tenant-a', envelope(), fetcher)).rejects.toThrow(
      'not approved',
    );
    process.env.MQTT_BRIDGE_INTERNAL_BASE = 'http://mqtt-bridge:4000';
    delete process.env.MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'must-not-substitute';
    await expect(publishAiWakeToBridge('tenant-a', envelope(), fetcher)).rejects.toThrow(
      'credential',
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('refuses failure, redirect, missing or mismatched acknowledgements', async () => {
    for (const response of [
      new Response('', { status: 503 }),
      new Response('', { status: 302 }),
      new Response('{}'),
      new Response(JSON.stringify({ accepted: true, noticeId: 'other' })),
    ]) {
      await expect(
        publishAiWakeToBridge('tenant-a', envelope(), jest.fn().mockResolvedValue(response)),
      ).rejects.toThrow();
    }
    await expect(
      publishAiWakeToBridge(
        'tenant-a',
        envelope(),
        jest.fn().mockRejectedValue(new Error('private network')),
      ),
    ).rejects.toThrow('bridge is unavailable');
  });
});
