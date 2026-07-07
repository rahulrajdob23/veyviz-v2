import {
  resolveAllowlistedUpstreamBase,
  resolveAlertsApiBase,
  resolveCoreApiBase,
  resolveMediaMtxWhepBase,
  resolveMqttBridgeBase,
  resolveReportsApiBase,
  resolveTopologyApiBase,
} from './upstream-policy';

describe('upstream-policy', () => {
  const env = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...env };
    delete process.env.API_BASE_CORE;
    delete process.env.API_BASE_INTERNAL;
    delete process.env.NEXT_PUBLIC_API_BASE;
    delete process.env.API_BASE_ALERTS;
    delete process.env.API_BASE_TOPOLOGY;
    delete process.env.API_BASE_REPORTS;
    delete process.env.MEDIA_MTX_WHEP_BASE;
    delete process.env.MQTT_BRIDGE_INTERNAL_BASE;
    delete process.env.MQTT_BRIDGE_API_BASE;
  });

  afterAll(() => {
    process.env = env;
  });

  it('rejects a host outside the allowlist', () => {
    process.env.API_BASE_CORE = 'https://evil.example:3443';

    expect(() => resolveCoreApiBase()).toThrow(/allowlist/i);
  });

  it('rejects credentials embedded in the base url', () => {
    expect(() =>
      resolveAllowlistedUpstreamBase({
        label: 'test',
        defaultBase: 'https://user:pass@api-gateway-core:3443',
        allowedHosts: ['api-gateway-core'],
      }),
    ).toThrow(/credentials are not allowed/i);
  });

  it('accepts the fixed mqtt bridge upstream', () => {
    expect(resolveMqttBridgeBase()).toBe('http://mqtt-bridge:4000');
  });

  it('defaults the in-cluster MediaMTX WHEP upstream to HTTP', () => {
    expect(resolveMediaMtxWhepBase()).toBe('http://mediamtx:8889');
  });

  it('defaults feature and auxiliary upstreams to the internal api gateway', () => {
    expect(resolveAlertsApiBase()).toBe('http://api-gateway-alerts:3001');
    expect(resolveTopologyApiBase()).toBe('http://api-gateway-core:3001');
    expect(resolveReportsApiBase()).toBe('http://api-gateway-core:3001');
  });

  it('accepts GKE cluster-internal api gateway service urls', () => {
    process.env.API_BASE_CORE = 'http://api-gateway-core:3001';
    process.env.API_BASE_ALERTS = 'http://api-gateway-alerts:3001';
    process.env.API_BASE_TOPOLOGY = 'http://api-gateway-core:3001';
    process.env.API_BASE_REPORTS = 'http://api-gateway-core:3001';

    expect(resolveCoreApiBase()).toBe('http://api-gateway-core:3001');
    expect(resolveAlertsApiBase()).toBe('http://api-gateway-alerts:3001');
    expect(resolveTopologyApiBase()).toBe('http://api-gateway-core:3001');
    expect(resolveReportsApiBase()).toBe('http://api-gateway-core:3001');
  });

  it('does not let alerts traffic silently fall back to the core gateway', () => {
    process.env.API_BASE_ALERTS = '';
    process.env.API_BASE_CORE = 'http://api-gateway-core:3001';

    expect(resolveAlertsApiBase()).toBe('http://api-gateway-alerts:3001');
  });

  it('rejects direct microservice bases for web http upstreams', () => {
    process.env.API_BASE_ALERTS = 'http://alerts-service:7001';
    process.env.API_BASE_TOPOLOGY = 'https://topology-service:7001';
    process.env.API_BASE_REPORTS = 'http://reports-service:7001';

    expect(() => resolveAlertsApiBase()).toThrow(/allowlist|port|protocol/i);
    expect(() => resolveTopologyApiBase()).toThrow(/allowlist|port|protocol/i);
    expect(() => resolveReportsApiBase()).toThrow(/allowlist|port|protocol/i);
  });
});
