import { ConflictException, Injectable } from '@nestjs/common';
import { isIP } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

import { readPositiveInt } from '../common/values';
import { aggregateForensicsStatus, flattenForensicsResults } from './forensics.store';
import type {
  ForensicsResult,
  ForensicsSearchPerson,
  ForensicsSearchSource,
  ForensicsSearchTask,
} from './forensics.types';

type ProcessorRequest = {
  searchId: string;
  taskId: string;
  tenantId: string;
  processorEndpointUrl?: string;
  deliveryLeaseExpiresAt?: number;
  source: ForensicsSearchSource;
  person: ForensicsSearchPerson;
  callbackUrl: string;
  requestId?: string;
};

type SubmitResult = {
  accepted: boolean;
  externalJobId?: string;
  raw?: unknown;
};

const DEFAULT_TIMEOUT_MS = 15_000;

@Injectable()
export class ForensicsProcessorAdapterService {
  private readonly enabled: boolean;
  private readonly processorBaseUrl: string;
  private readonly callbackBaseUrl: string;
  private readonly timeoutMs: number;
  private readonly allowedSourceHosts: string[];
  private readonly allowedProcessorBaseUrls: string[];
  private readonly enforceProcessorAllowlist: boolean;
  private readonly allowInternalHttpProcessorUrls: boolean;
  private readonly authToken =
    process.env.FORENSICS_PROCESSOR_BEARER_TOKEN?.trim() ||
    readSecretFile(process.env.FORENSICS_PROCESSOR_BEARER_TOKEN_FILE);

  constructor() {
    this.enabled = readBooleanEnv(process.env.FORENSICS_PROCESSOR_ENABLED, true);
    this.timeoutMs = readPositiveInt(
      process.env.FORENSICS_PROCESSOR_TIMEOUT_MS,
      DEFAULT_TIMEOUT_MS,
    );
    if (!this.enabled) {
      this.allowedSourceHosts = [];
      this.allowedProcessorBaseUrls = [];
      this.enforceProcessorAllowlist = true;
      this.allowInternalHttpProcessorUrls = false;
      this.processorBaseUrl = '';
      this.callbackBaseUrl = '';
      return;
    }

    this.allowedSourceHosts = readDelimitedEnv(process.env.FORENSICS_ALLOWED_SOURCE_HOSTS).map(
      (value) => validateAllowedSourceHost(normalizeHost(value)),
    );
    if (!this.allowedSourceHosts.length) {
      throw new Error('FORENSICS_ALLOWED_SOURCE_HOSTS is required.');
    }
    this.enforceProcessorAllowlist = readBooleanEnv(
      process.env.FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS,
      true,
    );
    this.allowedProcessorBaseUrls = readDelimitedEnv(
      process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS,
    );
    this.allowInternalHttpProcessorUrls = readBooleanEnv(
      process.env.FORENSICS_ALLOW_INTERNAL_HTTP_PROCESSOR_URLS,
      false,
    );
    this.processorBaseUrl = resolveProcessorBaseUrl({
      label: 'forensics processor',
      candidate: process.env.FORENSICS_PROCESSOR_BASE_URL,
      allowedBaseUrls: this.allowedProcessorBaseUrls,
      enforceAllowlist: this.enforceProcessorAllowlist,
      allowInternalHttp: this.allowInternalHttpProcessorUrls,
    });
    this.callbackBaseUrl = resolveCallbackBaseUrl(
      process.env.FORENSICS_PROCESSOR_CALLBACK_BASE_URL,
    );
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  buildCallbackUrl(): string {
    if (!this.enabled) {
      throw new Error('Forensics processor integration is disabled.');
    }
    return new URL(
      '/ingest-api/api/forensics/callbacks/search-results',
      this.callbackBaseUrl,
    ).toString();
  }

  assertSourceAllowed(source: ForensicsSearchSource): void {
    if (source.type === 'approvedUrl') {
      assertApprovedSourceUrl(source.url, this.allowedSourceHosts);
      return;
    }
    if (!source.url) {
      throw new Error('recording source url is required');
    }
    assertRecordingSourceUrl(source.url, this.allowedSourceHosts);
  }

  async submitSearchTask(input: ProcessorRequest): Promise<SubmitResult> {
    if (!this.enabled) {
      throw new Error('Forensics processor integration is disabled.');
    }
    this.assertSourceAllowed(input.source);
    if (input.deliveryLeaseExpiresAt !== undefined && !input.processorEndpointUrl?.trim())
      throw new ConflictException('Assigned Forensics processor destination is unavailable');

    const targetUrl = resolveProcessorTargetUrl(input.processorEndpointUrl, this.processorBaseUrl);
    const allowedBaseUrls = input.processorEndpointUrl
      ? this.allowedProcessorBaseUrls
      : [this.processorBaseUrl];

    const deadlineMs = input.deliveryLeaseExpiresAt === undefined
      ? undefined : Math.min(input.deliveryLeaseExpiresAt, Date.now() + this.timeoutMs);
    assertDeliveryDeadline(deadlineMs);
    const controller = deadlineMs === undefined ? undefined : new AbortController();
    const totalTimer = controller && deadlineMs !== undefined
      ? setTimeout(() => controller.abort(), Math.max(1, deadlineMs - Date.now()))
      : undefined;
    try {
      const response = await fetchWithTimeoutAndRetry(targetUrl, {
        method: 'POST',
        headers: buildHeaders(this.authToken, input.tenantId),
        body: JSON.stringify({
          searchId: input.searchId,
          taskId: input.taskId,
          tenantId: input.tenantId,
          requestId: input.requestId,
          callbackUrl: input.callbackUrl,
          source: { ...input.source },
          person: { ...input.person },
        }),
        timeoutMs: this.timeoutMs,
        retries: 0,
        deadlineMs,
        signal: controller?.signal,
        policy: this.enforceProcessorAllowlist
          ? {
              label: 'forensics processor',
              allowedBaseUrls,
            }
          : undefined,
      });

      if (!response.ok) {
        const message = await readResponseText(response);
        throw new Error(
          `forensics processor rejected task ${input.taskId} (${response.status}): ${message}`,
        );
      }

      const raw = await parseMaybeJson(response);
      assertDeliveryDeadline(deadlineMs, controller?.signal);
      return { accepted: true, externalJobId: readJobId(raw), raw };
    } finally {
      if (totalTimer) clearTimeout(totalTimer);
      controller?.abort();
    }
  }
}

function resolveProcessorTargetUrl(
  processorEndpointUrl: string | undefined,
  processorBaseUrl: string,
): string {
  const exactEndpoint = processorEndpointUrl?.trim();
  if (exactEndpoint) {
    return normalizeUrl(exactEndpoint);
  }
  return new URL('/api/forensics/searches', processorBaseUrl).toString();
}

export function assertApprovedSourceUrl(targetUrl: string, allowedHosts: string[]) {
  assertAllowedSourceUrl(targetUrl, allowedHosts, { allowQuery: false });
}

export function assertRecordingSourceUrl(targetUrl: string, allowedHosts: string[]) {
  assertAllowedSourceUrl(targetUrl, allowedHosts, { allowQuery: true });
}

function assertAllowedSourceUrl(
  targetUrl: string,
  allowedHosts: string[],
  options: {
    allowQuery: boolean;
  },
) {
  const parsed = new URL(targetUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('approved source url must use https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('credentials are not allowed in approved source urls');
  }
  if ((!options.allowQuery && parsed.search) || parsed.hash) {
    throw new Error('query strings and fragments are not allowed in approved source urls');
  }

  const hostname = parsed.hostname.trim().toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost')) {
    throw new Error('localhost is not allowed in approved source urls');
  }
  if (isIP(hostname)) {
    throw new Error('ip literal hosts are not allowed in approved source urls');
  }
  if (isPrivateHost(hostname)) {
    throw new Error('private hostnames are not allowed in approved source urls');
  }

  const matches = allowedHosts.some((allowed) => {
    const normalized = normalizeHost(allowed);
    return hostname === normalized || hostname.endsWith(`.${normalized}`);
  });

  if (!matches) {
    throw new Error('approved source url is not in the allowlist');
  }
}

export function aggregateTaskResults(tasks: ForensicsSearchTask[]): ForensicsResult[] {
  return flattenForensicsResults(tasks);
}

export function aggregateTaskStatuses(
  tasks: ForensicsSearchTask[],
): ReturnType<typeof aggregateForensicsStatus> {
  return aggregateForensicsStatus(tasks.map((task) => task.status));
}

function buildHeaders(authToken?: string, tenantId?: string): HeadersInit {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (authToken) {
    headers.authorization = `Bearer ${authToken}`;
  }
  const normalizedTenantId = tenantId?.trim();
  if (normalizedTenantId) {
    headers['x-veyviz-tenant-id'] = normalizedTenantId;
  }
  return headers;
}

async function fetchWithTimeoutAndRetry(
  url: string,
  init: RequestInit & {
    timeoutMs: number;
    retries: number;
    deadlineMs?: number;
    policy?: { label: string; allowedBaseUrls: string[] };
  },
): Promise<Response> {
  const { timeoutMs, retries, deadlineMs, policy, signal, ...requestInit } = init;
  assertAllowedOutboundUrl(url, policy);

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    assertDeliveryDeadline(deadlineMs, signal);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        ...requestInit,
        redirect: requestInit.redirect ?? 'error',
        signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
      });
      if (response.status >= 500 && attempt < retries) {
        await wait(200 * (attempt + 1), undefined, { signal: signal ?? undefined });
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt >= retries) {
        throw error;
      }
      await wait(200 * (attempt + 1), undefined, { signal: signal ?? undefined });
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('internal fetch failed');
}

function assertDeliveryDeadline(deadlineMs: number | undefined, signal?: AbortSignal | null) {
  if (signal?.aborted || (deadlineMs !== undefined && !(deadlineMs > Date.now())))
    throw new ConflictException('Forensics processor delivery deadline elapsed');
}

function assertAllowedOutboundUrl(
  targetUrl: string,
  policy?: { label: string; allowedBaseUrls: string[] },
) {
  if (!policy) {
    return;
  }

  const parsedTarget = new URL(targetUrl);
  if (parsedTarget.username || parsedTarget.password) {
    throw new Error(`credentials are not allowed in ${policy.label} target`);
  }

  const targetPrefix = `${parsedTarget.protocol}//${parsedTarget.host}${parsedTarget.pathname.replace(/\/+$/, '')}`;
  const allowedPrefixes = policy.allowedBaseUrls.map((value) => {
    const parsed = new URL(normalizeUrl(value));
    return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
  });

  const match = allowedPrefixes.some((prefix) => {
    return targetPrefix === prefix || targetUrl.startsWith(`${prefix}/`);
  });

  if (!match) {
    throw new Error(`${policy.label} target "${targetUrl}" is not in the outbound allowlist`);
  }
}

function resolveProcessorBaseUrl(input: {
  label: string;
  candidate: string | undefined;
  allowedBaseUrls: string[];
  enforceAllowlist: boolean;
  allowInternalHttp: boolean;
}): string {
  if (!input.enforceAllowlist) {
    const direct = input.candidate?.trim();
    if (!direct) {
      throw new Error(
        'FORENSICS_PROCESSOR_BASE_URL is required when processor allowlist enforcement is disabled.',
      );
    }
    const normalized = normalizeUrl(direct);
    assertSafeProcessorBaseUrl(normalized, input.label, input.allowInternalHttp);
    return normalized;
  }

  if (!input.allowedBaseUrls.length) {
    throw new Error('FORENSICS_ALLOWED_PROCESSOR_BASE_URLS is required.');
  }

  const resolved = normalizeUrl(input.candidate?.trim() || input.allowedBaseUrls[0] || '');
  const normalizedAllowed = input.allowedBaseUrls.map((value) => normalizeUrl(value));
  normalizedAllowed.forEach((value) => {
    assertSafeProcessorBaseUrl(value, input.label, input.allowInternalHttp);
  });

  if (!normalizedAllowed.includes(resolved)) {
    throw new Error(`${input.label} base "${resolved}" is not in the outbound allowlist`);
  }

  assertSafeProcessorBaseUrl(resolved, input.label, input.allowInternalHttp);
  return resolved;
}

function resolveCallbackBaseUrl(candidate: string | undefined): string {
  const resolved = candidate?.trim();
  if (!resolved) {
    throw new Error('FORENSICS_PROCESSOR_CALLBACK_BASE_URL is required.');
  }
  const normalized = normalizeUrl(resolved);
  if (!normalized.startsWith('https://')) {
    throw new Error('FORENSICS_PROCESSOR_CALLBACK_BASE_URL must use https.');
  }
  return normalized;
}

function assertSafeProcessorBaseUrl(
  normalizedUrl: string,
  label: string,
  allowInternalHttp: boolean,
) {
  const parsed = new URL(normalizedUrl);
  if (parsed.username || parsed.password) {
    throw new Error(`credentials are not allowed in ${label} base`);
  }
  const hostname = parsed.hostname.trim().toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost')) {
    throw new Error(`${label} base cannot target localhost`);
  }
  const internalTarget = isPrivateHost(hostname) || isPrivateIpLiteral(hostname);

  if (parsed.protocol === 'https:') {
    if (isIP(hostname) && !allowInternalHttp) {
      throw new Error(`${label} base cannot target ip literal hosts`);
    }
    if (isPrivateHost(hostname) && !allowInternalHttp) {
      throw new Error(`${label} base cannot target private hostnames`);
    }
    if (isIP(hostname) && allowInternalHttp && !isPrivateIpLiteral(hostname)) {
      throw new Error(`${label} base cannot target public ip literal hosts`);
    }
    return;
  }

  if (parsed.protocol === 'http:') {
    if (!allowInternalHttp) {
      throw new Error(`${label} base must use https`);
    }
    if (!internalTarget) {
      throw new Error(`${label} base can use http only for private/internal targets`);
    }
    return;
  }

  throw new Error(`${label} base must use http or https`);
}

function normalizeUrl(value: string): string {
  const parsed = new URL(value);
  if (parsed.username || parsed.password) {
    throw new Error(`credentials are not allowed in ${value}`);
  }
  parsed.hash = '';
  parsed.search = '';
  parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '';
  return parsed.toString().replace(/\/$/, '');
}

function normalizeHost(value: string): string {
  return value.trim().toLowerCase();
}

function validateAllowedSourceHost(value: string): string {
  if (!value) {
    throw new Error('approved source allowlist entries must not be empty');
  }
  if (value === 'localhost' || value.endsWith('.localhost')) {
    throw new Error('localhost is not allowed in approved source allowlist entries');
  }
  if (isIP(value)) {
    throw new Error('ip literal hosts are not allowed in approved source allowlist entries');
  }
  if (isPrivateHost(value)) {
    throw new Error('private hostnames are not allowed in approved source allowlist entries');
  }
  return value;
}

function readDelimitedEnv(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function readBooleanEnv(value: string | undefined, fallback: boolean): boolean {
  if (!value) {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) {
    return true;
  }
  if (['0', 'false', 'no', 'off'].includes(normalized)) {
    return false;
  }
  return fallback;
}

function isPrivateHost(hostname: string): boolean {
  if (hostname === 'localhost') return true;
  if (hostname.endsWith('.local') || hostname.endsWith('.internal')) return true;
  return false;
}

function isPrivateIpLiteral(hostname: string): boolean {
  const version = isIP(hostname);
  if (version === 4) {
    const octets = hostname.split('.').map((value) => Number(value));
    if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value))) {
      return false;
    }
    const [first, second] = octets;
    return (
      first === 10 ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168)
    );
  }
  if (version === 6) {
    const normalized = hostname.toLowerCase();
    return normalized.startsWith('fc') || normalized.startsWith('fd');
  }
  return false;
}

async function parseMaybeJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('json')) {
    return undefined;
  }
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

async function readResponseText(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.trim().slice(0, 500) || response.statusText || 'unknown error';
  } catch {
    return response.statusText || 'unknown error';
  }
}

function readJobId(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  const jobId =
    typeof record.job_id === 'string'
      ? record.job_id
      : typeof record.opId === 'string'
        ? record.opId
        : typeof record.taskId === 'string'
          ? record.taskId
          : undefined;
  return jobId?.trim() || undefined;
}

function readSecretFile(path: string | undefined): string | undefined {
  const trimmedPath = path?.trim();
  if (!trimmedPath || !existsSync(trimmedPath)) {
    return undefined;
  }
  return readFileSync(trimmedPath, 'utf8').trim();
}
