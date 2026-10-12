import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { firstValueFrom, timeout } from 'rxjs';
import { readInternalServiceToken } from './internal-auth';

export type MobileOwner =
  | 'topology'
  | 'analytics'
  | 'alerts'
  | 'recordings'
  | 'lpr'
  | 'iam'
  | 'tenancy'
  | 'reports';

type ClientConfig = {
  hostEnvKeys: string[];
  portEnvKeys: string[];
  defaultHost: string;
  tlsServername: string;
  tlsDefault?: boolean;
  defaultPort?: number;
};

const CLIENT_CONFIGS: Record<MobileOwner, ClientConfig> = {
  tenancy: {
    hostEnvKeys: ['TENANCY_SERVICE_HOST', 'TENANCY_HOST'],
    portEnvKeys: ['TENANCY_SERVICE_PORT', 'TENANCY_PORT'],
    defaultHost: 'tenancy-service',
    defaultPort: 7015,
    tlsServername: 'tenancy-service',
  },
  topology: {
    hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
    portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    defaultHost: 'topology-service',
    tlsServername: 'topology-service',
  },
  analytics: {
    hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST'],
    portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'],
    defaultHost: 'analytics-service',
    tlsServername: 'analytics-service',
    tlsDefault: false,
  },
  alerts: {
    hostEnvKeys: ['ALERTS_SERVICE_HOST'],
    portEnvKeys: ['ALERTS_SERVICE_PORT'],
    defaultHost: 'alerts-service',
    tlsServername: 'alerts-service',
  },
  recordings: {
    hostEnvKeys: ['RECORDINGS_SERVICE_HOST', 'RECORDINGS_HOST'],
    portEnvKeys: ['RECORDINGS_SERVICE_PORT', 'RECORDINGS_PORT'],
    defaultHost: 'recordings-service',
    tlsServername: 'recordings-service',
  },
  lpr: {
    hostEnvKeys: ['LPR_SERVICE_HOST', 'LPR_HOST'],
    portEnvKeys: ['LPR_SERVICE_PORT', 'LPR_PORT'],
    defaultHost: 'lpr-service',
    tlsServername: 'lpr-service',
    tlsDefault: false,
  },
  iam: {
    hostEnvKeys: ['IAM_SERVICE_HOST', 'IAM_HOST'],
    portEnvKeys: ['IAM_SERVICE_PORT', 'IAM_PORT'],
    defaultHost: 'iam-service',
    tlsServername: 'iam-service',
  },
  reports: {
    hostEnvKeys: ['REPORTS_SERVICE_HOST', 'REPORTS_HOST'],
    portEnvKeys: ['REPORTS_SERVICE_PORT', 'REPORTS_PORT'],
    defaultHost: 'reports-service',
    tlsServername: 'reports-service',
  },
};

@Injectable()
export class MobileOwnerClients implements OnModuleDestroy {
  private readonly clients = new Map<MobileOwner, ClientProxy>();

  async send<T>(owner: MobileOwner, command: string, payload: Record<string, unknown>): Promise<T> {
    const tenantId = cleanString(payload.tenantId);
    if (!tenantId) throw new Error('tenantId is required for mobile owner call');
    const request = {
      ...payload,
      tenantId,
      internalToken: readInternalServiceToken(),
    };
    const timeoutMs = readTimeoutMs();
    return firstValueFrom(
      this.client(owner).send<T>({ cmd: command }, request).pipe(timeout(timeoutMs)),
    );
  }

  async sendSystem<T>(
    owner: MobileOwner,
    command: string,
    payload: Record<string, unknown> = {},
  ): Promise<T> {
    const request = { ...payload, internalToken: readInternalServiceToken() };
    return firstValueFrom(
      this.client(owner).send<T>({ cmd: command }, request).pipe(timeout(readTimeoutMs())),
    );
  }

  async sendSubscriberSystem<T>(
    owner: MobileOwner,
    command: string,
    payload: Record<string, unknown> = {},
  ): Promise<T> {
    const request = {
      ...payload,
      internalToken: readInternalServiceToken(),
      subscriberToken: readMobileNotificationSubscriberToken(),
    };
    return firstValueFrom(
      this.client(owner).send<T>({ cmd: command }, request).pipe(timeout(readTimeoutMs())),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(
      [...this.clients.values()].map((client) =>
        Promise.resolve(client.close()).catch(() => undefined),
      ),
    );
  }

  private client(owner: MobileOwner): ClientProxy {
    const existing = this.clients.get(owner);
    if (existing) return existing;
    const created = createClient(CLIENT_CONFIGS[owner]);
    this.clients.set(owner, created);
    return created;
  }
}

export function hasMobileNotificationSubscriberToken() {
  return Boolean(
    readSecretValue(
      'MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN_FILE',
      'MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN',
    ),
  );
}

function readMobileNotificationSubscriberToken() {
  const value = readSecretValue(
    'MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN_FILE',
    'MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN',
  );
  if (!value) {
    throw new Error(
      'MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN is required when notification consumers are enabled',
    );
  }
  return value;
}

function readSecretValue(fileKey: string, valueKey: string) {
  const direct = process.env[valueKey]?.trim();
  if (direct) return direct;
  const filePath = process.env[fileKey]?.trim();
  return filePath && existsSync(filePath) ? readFileSync(filePath, 'utf8').trim() : undefined;
}

function createClient(config: ClientConfig): ClientProxy {
  const host = readFirstEnv(config.hostEnvKeys) ?? config.defaultHost;
  const port = readFirstNumberEnv(config.portEnvKeys) ?? config.defaultPort ?? 7001;
  return ClientProxyFactory.create({
    transport: Transport.TCP,
    options: {
      host,
      port,
      tlsOptions: buildTlsOptions(host, config),
    },
  });
}

function buildTlsOptions(host: string, config: ClientConfig): ConnectionOptions | undefined {
  if (!tlsEnabled(config)) return undefined;
  const caPath =
    process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() ||
    '/run/internal-http-pki/internal-http-ca.crt';
  if (!existsSync(caPath)) {
    if (process.env.NODE_ENV === 'test') return undefined;
    throw new Error(`INTERNAL_SERVICE_CA_CERT_FILE is missing: ${caPath}`);
  }
  return {
    ca: [readFileSync(caPath)],
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    servername: config.tlsServername || host,
  };
}

function tlsEnabled(config: ClientConfig): boolean {
  for (const key of [...config.hostEnvKeys, ...config.portEnvKeys].map((key) =>
    key.replace(/_(HOST|PORT)$/, '_TLS_ENABLED'),
  )) {
    const value = process.env[key]?.trim().toLowerCase();
    if (value) return !['false', '0', 'off'].includes(value);
  }
  const global = process.env.INTERNAL_SERVICE_TLS_ENABLED?.trim().toLowerCase();
  if (global) return !['false', '0', 'off'].includes(global);
  return config.tlsDefault !== false;
}

function readTimeoutMs(): number {
  const value = Number(process.env.MOBILE_OWNER_RPC_TIMEOUT_MS ?? 5_000);
  return Number.isFinite(value) && value >= 250 && value <= 30_000 ? value : 5_000;
}

function readFirstEnv(keys: string[]): string | undefined {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

function readFirstNumberEnv(keys: string[]): number | undefined {
  for (const key of keys) {
    const value = Number(process.env[key]?.trim());
    if (Number.isFinite(value) && value > 0 && value <= 65_535) return value;
  }
  return undefined;
}

function cleanString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
