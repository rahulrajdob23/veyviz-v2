import { BadRequestException, Injectable } from '@nestjs/common';
import { DeviceIdentityAuthorityService } from './domain/device-identity-authority.service';

export type DeviceIdentityMessage = {
  internalToken?: string;
  tenantId?: string;
  id?: string;
  actorId?: string;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  responseConfig?: BootstrapResponseConfig;
};

type BootstrapResponseConfig = {
  connectorApiBase?: string;
  publicApiBase?: string;
  appHost?: string;
  connectorApiHost?: string;
  connectorBootstrapBase?: string;
  connectorBootstrapHost?: string;
  mqttPublicUrl?: string;
  fallbackMqttPublicUrl?: string;
  deviceBootstrapCertEndpoint?: string;
};

@Injectable()
export class DeviceIdentityPolicyService {
  constructor(private readonly authority: DeviceIdentityAuthorityService) {}

  async issueBootstrapToken(payload: DeviceIdentityMessage) {
    const result = await this.authority.issueDeviceBootstrapToken(
      requireString(payload.tenantId, 'tenantId'),
      requireRecord(payload.body, 'body'),
      readString(payload.actorId) || 'system',
    );

    const config = payload.responseConfig ?? {};
    // connector-bootstrap and connector-api are machine paths served by the ingest edge,
    // not the browser host. publicApiBase/appHost are browser-host values, so leaving
    // them in the candidate list let a browser host win over the ingest fallback when
    // the explicit connector base was unset — the same class of bug the ingest-host
    // rename fixed. Only explicit connector bases, then the ingest-host fallback.
    const bootstrapBase = resolveConnectorBase({
      candidates: [config.connectorBootstrapBase, config.connectorBootstrapHost],
      pathPrefix: '/connector-bootstrap',
      fallback: 'https://hubingest.veyviz.com/connector-bootstrap',
    });
    const publishBase = resolveConnectorBase({
      candidates: [config.connectorApiBase, config.connectorApiHost],
      pathPrefix: '/connector-api',
      fallback: 'https://hubingest.veyviz.com/connector-api',
    });
    const mqttEndpoint = resolveMqttEndpoint(
      readString(config.mqttPublicUrl) || readString(config.fallbackMqttPublicUrl),
    );

    return {
      data: {
        ...(result?.data ?? {}),
        tenantId: payload.tenantId,
        bootstrapEndpoint: resolveBootstrapCertEndpoint(
          config.deviceBootstrapCertEndpoint,
          bootstrapBase,
        ),
        publishTicketEndpoint: `${publishBase}/api/device/publish-ticket`,
        ...(mqttEndpoint ? { mqttEndpoint, mqttUri: mqttEndpoint } : {}),
      },
    };
  }

  async getActiveCertificate(payload: DeviceIdentityMessage) {
    return this.authority.deviceActiveCertificate(
      requireString(payload.tenantId, 'tenantId'),
      requireString(payload.id, 'deviceId'),
    );
  }

  async listMappingViolations(payload: DeviceIdentityMessage) {
    const result = await this.authority.mappingViolations(
      requireString(payload.tenantId, 'tenantId'),
    );
    if (!Array.isArray(result?.data)) return result;
    return {
      ...result,
      data: result.data.map((row) => redactMappingViolation(row)),
    };
  }
}

function redactMappingViolation(row: unknown) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
  const entry = row as Record<string, unknown>;
  const context = entry.context;
  if (!context || typeof context !== 'object') return entry;
  return {
    ...entry,
    context: {
      redacted: true,
      redactionReason: 'raw_device_mapping_context_hidden',
      fieldCount: Array.isArray(context)
        ? context.length
        : Object.keys(context as Record<string, unknown>).length,
    },
  };
}

function resolveConnectorBase(input: {
  candidates: Array<string | undefined>;
  pathPrefix: '/connector-api' | '/connector-bootstrap';
  fallback: string;
}) {
  const candidate = input.candidates.map(readString).find(Boolean);
  if (!candidate) return input.fallback;
  const url = /^https?:\/\//i.test(candidate)
    ? new URL(candidate)
    : new URL(`https://${candidate}`);
  const path = url.pathname.replace(/\/+$/, '');
  if (!path || path === '/' || !path.startsWith(input.pathPrefix)) {
    url.pathname = input.pathPrefix;
  }
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/$/, '');
}

function resolveBootstrapCertEndpoint(explicit: string | undefined, fallbackBase: string) {
  const candidate = readString(explicit);
  if (!candidate) return `${fallbackBase}/api/device/bootstrap-cert`;
  const url = /^https?:\/\//i.test(candidate)
    ? new URL(candidate)
    : new URL(`https://${candidate}`);
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/$/, '');
}

function resolveMqttEndpoint(value: string | undefined) {
  const candidate = readString(value);
  if (!candidate) return '';
  const url = /^mqtts?:\/\//i.test(candidate)
    ? new URL(candidate)
    : new URL(`mqtts://${candidate}`);
  url.pathname = '';
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/$/, '');
}

function readString(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function requireString(value: unknown, label: string) {
  const normalized = readString(value);
  if (!normalized) throw new BadRequestException(`${label} is required`);
  return normalized;
}

function requireRecord(value: unknown, label: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException(`${label} is required`);
  }
  return value as Record<string, unknown>;
}
