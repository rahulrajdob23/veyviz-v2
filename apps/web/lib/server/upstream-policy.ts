type AllowedBaseOptions = {
  envValues?: Array<string | undefined>;
  defaultBase: string;
  allowedHosts: string[];
  allowedProtocols?: string[];
  allowedPorts?: number[];
  allowedPathPrefixes?: string[];
  label: string;
};

function normalizeBaseUrl(raw: string): URL {
  const parsed = new URL(raw);
  if (parsed.username || parsed.password) {
    throw new Error(`credentials are not allowed in upstream base: ${raw}`);
  }
  parsed.hash = '';
  parsed.search = '';
  parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '';
  return parsed;
}

function matchesAllowedPrefix(pathname: string, prefixes?: string[]): boolean {
  if (!prefixes || prefixes.length === 0) {
    return true;
  }
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function explicitPort(url: URL): number {
  if (url.port) {
    return Number(url.port);
  }
  return url.protocol === 'https:' ? 443 : 80;
}

export function resolveAllowlistedUpstreamBase(options: AllowedBaseOptions): string {
  const rawCandidate =
    options.envValues?.find(
      (value): value is string => typeof value === 'string' && value.trim().length > 0,
    ) ?? options.defaultBase;
  const parsed = normalizeBaseUrl(rawCandidate.trim());
  const allowedProtocols = options.allowedProtocols ?? ['http:', 'https:'];

  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(`${options.label} protocol must be one of ${allowedProtocols.join(', ')}`);
  }

  if (!options.allowedHosts.includes(parsed.hostname)) {
    throw new Error(`${options.label} host "${parsed.hostname}" is not in the allowlist`);
  }

  if (
    options.allowedPorts &&
    options.allowedPorts.length > 0 &&
    !options.allowedPorts.includes(explicitPort(parsed))
  ) {
    throw new Error(`${options.label} port ${explicitPort(parsed)} is not in the allowlist`);
  }

  if (!matchesAllowedPrefix(parsed.pathname, options.allowedPathPrefixes)) {
    throw new Error(`${options.label} path "${parsed.pathname || '/'}" is not in the allowlist`);
  }

  return parsed.toString().replace(/\/$/, '');
}

export function resolveCoreApiBase(): string {
  return resolveAllowlistedUpstreamBase({
    label: 'core api upstream',
    envValues: [
      process.env.API_BASE_CORE,
      process.env.API_BASE_INTERNAL,
      process.env.NEXT_PUBLIC_API_BASE,
    ],
    defaultBase: 'http://api-gateway-core:3001',
    allowedHosts: [
      'api-gateway-core',
      'api-gateway',
      process.env.APP_HOST?.trim() || '',
      process.env.APP_DOMAIN?.trim() || '',
      'hub.localtest.me',
      'hub.veyviz.com',
      'hub.veyviz.com',
    ].filter(Boolean),
    allowedPorts: [3001, 443, 3443],
    allowedPathPrefixes: ['', '/api'],
  });
}

export function resolveAlertsApiBase(): string {
  return resolveAllowlistedUpstreamBase({
    label: 'alerts api upstream',
    envValues: [process.env.API_BASE_ALERTS],
    defaultBase: 'http://api-gateway-alerts:3001',
    allowedHosts: ['api-gateway-alerts', 'api-gateway'],
    allowedPorts: [3001, 3443],
    allowedProtocols: ['http:', 'https:'],
    allowedPathPrefixes: ['', '/api'],
  });
}

export function resolveTopologyApiBase(): string {
  return resolveAllowlistedUpstreamBase({
    label: 'topology api upstream',
    envValues: [process.env.API_BASE_TOPOLOGY, process.env.API_BASE_CORE],
    defaultBase: 'http://api-gateway-core:3001',
    allowedHosts: ['api-gateway-topology', 'api-gateway-core', 'api-gateway'],
    allowedPorts: [3001, 3443],
    allowedProtocols: ['http:', 'https:'],
    allowedPathPrefixes: ['', '/api'],
  });
}

export function resolveReportsApiBase(): string {
  return resolveAllowlistedUpstreamBase({
    label: 'reports api upstream',
    envValues: [process.env.API_BASE_REPORTS, process.env.API_BASE_CORE],
    defaultBase: 'http://api-gateway-core:3001',
    allowedHosts: ['api-gateway-reports', 'api-gateway-core', 'api-gateway'],
    allowedPorts: [3001, 3443],
    allowedProtocols: ['http:', 'https:'],
    allowedPathPrefixes: ['', '/api'],
  });
}

export function resolveMqttBridgeBase(): string {
  return resolveAllowlistedUpstreamBase({
    label: 'mqtt bridge upstream',
    envValues: [process.env.MQTT_BRIDGE_INTERNAL_BASE, process.env.MQTT_BRIDGE_API_BASE],
    defaultBase: 'http://mqtt-bridge:4000',
    allowedHosts: ['mqtt-bridge'],
    allowedPorts: [4000, 4443],
    allowedProtocols: ['http:', 'https:'],
    allowedPathPrefixes: ['', '/api', '/bridge'],
  });
}

export function resolveMediaMtxWhepBase(): string {
  return resolveAllowlistedUpstreamBase({
    label: 'mediamtx whep upstream',
    envValues: [process.env.MEDIA_MTX_WHEP_BASE],
    defaultBase: 'http://mediamtx:8889',
    allowedHosts: ['mediamtx'],
    allowedPorts: [8889],
    allowedProtocols: ['http:', 'https:'],
  });
}
