"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ForensicsProcessorAdapterService = void 0;
exports.assertApprovedSourceUrl = assertApprovedSourceUrl;
exports.assertRecordingSourceUrl = assertRecordingSourceUrl;
exports.aggregateTaskResults = aggregateTaskResults;
exports.aggregateTaskStatuses = aggregateTaskStatuses;
const common_1 = require("@nestjs/common");
const node_net_1 = require("node:net");
const node_fs_1 = require("node:fs");
const values_1 = require("../common/values");
const forensics_store_1 = require("./forensics.store");
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRIES = 1;
let ForensicsProcessorAdapterService = class ForensicsProcessorAdapterService {
    constructor() {
        this.authToken = process.env.FORENSICS_PROCESSOR_BEARER_TOKEN?.trim() ||
            readSecretFile(process.env.FORENSICS_PROCESSOR_BEARER_TOKEN_FILE);
        this.enabled = readBooleanEnv(process.env.FORENSICS_PROCESSOR_ENABLED, true);
        this.timeoutMs = (0, values_1.readPositiveInt)(process.env.FORENSICS_PROCESSOR_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
        this.retries = (0, values_1.readPositiveInt)(process.env.FORENSICS_PROCESSOR_RETRIES, DEFAULT_RETRIES);
        if (!this.enabled) {
            this.allowedSourceHosts = [];
            this.allowedProcessorBaseUrls = [];
            this.enforceProcessorAllowlist = true;
            this.allowInternalHttpProcessorUrls = false;
            this.processorBaseUrl = '';
            this.callbackBaseUrl = '';
            return;
        }
        this.allowedSourceHosts = readDelimitedEnv(process.env.FORENSICS_ALLOWED_SOURCE_HOSTS).map((value) => validateAllowedSourceHost(normalizeHost(value)));
        if (!this.allowedSourceHosts.length) {
            throw new Error('FORENSICS_ALLOWED_SOURCE_HOSTS is required.');
        }
        this.enforceProcessorAllowlist = readBooleanEnv(process.env.FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS, true);
        this.allowedProcessorBaseUrls = readDelimitedEnv(process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS);
        this.allowInternalHttpProcessorUrls = readBooleanEnv(process.env.FORENSICS_ALLOW_INTERNAL_HTTP_PROCESSOR_URLS, false);
        this.processorBaseUrl = resolveProcessorBaseUrl({
            label: 'forensics processor',
            candidate: process.env.FORENSICS_PROCESSOR_BASE_URL,
            allowedBaseUrls: this.allowedProcessorBaseUrls,
            enforceAllowlist: this.enforceProcessorAllowlist,
            allowInternalHttp: this.allowInternalHttpProcessorUrls,
        });
        this.callbackBaseUrl = resolveCallbackBaseUrl(process.env.FORENSICS_PROCESSOR_CALLBACK_BASE_URL);
    }
    isEnabled() {
        return this.enabled;
    }
    buildCallbackUrl() {
        if (!this.enabled) {
            throw new Error('Forensics processor integration is disabled.');
        }
        return new URL('/ingest-api/api/forensics/callbacks/search-results', this.callbackBaseUrl).toString();
    }
    assertSourceAllowed(source) {
        if (source.type === 'approvedUrl') {
            assertApprovedSourceUrl(source.url, this.allowedSourceHosts);
            return;
        }
        if (!source.url) {
            throw new Error('recording source url is required');
        }
        assertRecordingSourceUrl(source.url, this.allowedSourceHosts);
    }
    async submitSearchTask(input) {
        if (!this.enabled) {
            throw new Error('Forensics processor integration is disabled.');
        }
        this.assertSourceAllowed(input.source);
        const targetUrl = resolveProcessorTargetUrl(input.processorEndpointUrl, this.processorBaseUrl);
        const allowedBaseUrls = input.processorEndpointUrl
            ? this.allowedProcessorBaseUrls
            : [this.processorBaseUrl];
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
            retries: this.retries,
            policy: this.enforceProcessorAllowlist
                ? {
                    label: 'forensics processor',
                    allowedBaseUrls,
                }
                : undefined,
        });
        if (!response.ok) {
            const message = await readResponseText(response);
            throw new Error(`forensics processor rejected task ${input.taskId} (${response.status}): ${message}`);
        }
        const raw = await parseMaybeJson(response);
        const externalJobId = readJobId(raw);
        return {
            accepted: true,
            externalJobId,
            raw,
        };
    }
};
exports.ForensicsProcessorAdapterService = ForensicsProcessorAdapterService;
exports.ForensicsProcessorAdapterService = ForensicsProcessorAdapterService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [])
], ForensicsProcessorAdapterService);
function resolveProcessorTargetUrl(processorEndpointUrl, processorBaseUrl) {
    const exactEndpoint = processorEndpointUrl?.trim();
    if (exactEndpoint) {
        return normalizeUrl(exactEndpoint);
    }
    return new URL('/api/forensics/searches', processorBaseUrl).toString();
}
function assertApprovedSourceUrl(targetUrl, allowedHosts) {
    assertAllowedSourceUrl(targetUrl, allowedHosts, { allowQuery: false });
}
function assertRecordingSourceUrl(targetUrl, allowedHosts) {
    assertAllowedSourceUrl(targetUrl, allowedHosts, { allowQuery: true });
}
function assertAllowedSourceUrl(targetUrl, allowedHosts, options) {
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
    if ((0, node_net_1.isIP)(hostname)) {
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
function aggregateTaskResults(tasks) {
    return (0, forensics_store_1.flattenForensicsResults)(tasks);
}
function aggregateTaskStatuses(tasks) {
    return (0, forensics_store_1.aggregateForensicsStatus)(tasks.map((task) => task.status));
}
function buildHeaders(authToken, tenantId) {
    const headers = {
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
async function fetchWithTimeoutAndRetry(url, init) {
    const { timeoutMs, retries, policy, ...requestInit } = init;
    assertAllowedOutboundUrl(url, policy);
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await fetch(url, {
                ...requestInit,
                redirect: requestInit.redirect ?? 'error',
                signal: controller.signal,
            });
            if (response.status >= 500 && attempt < retries) {
                await wait(200 * (attempt + 1));
                continue;
            }
            return response;
        }
        catch (error) {
            lastError = error;
            if (attempt >= retries) {
                throw error;
            }
            await wait(200 * (attempt + 1));
        }
        finally {
            clearTimeout(timeout);
        }
    }
    throw lastError instanceof Error ? lastError : new Error('internal fetch failed');
}
function assertAllowedOutboundUrl(targetUrl, policy) {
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
function resolveProcessorBaseUrl(input) {
    if (!input.enforceAllowlist) {
        const direct = input.candidate?.trim();
        if (!direct) {
            throw new Error('FORENSICS_PROCESSOR_BASE_URL is required when processor allowlist enforcement is disabled.');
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
function resolveCallbackBaseUrl(candidate) {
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
function assertSafeProcessorBaseUrl(normalizedUrl, label, allowInternalHttp) {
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
        if ((0, node_net_1.isIP)(hostname) && !allowInternalHttp) {
            throw new Error(`${label} base cannot target ip literal hosts`);
        }
        if (isPrivateHost(hostname) && !allowInternalHttp) {
            throw new Error(`${label} base cannot target private hostnames`);
        }
        if ((0, node_net_1.isIP)(hostname) && allowInternalHttp && !isPrivateIpLiteral(hostname)) {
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
function normalizeUrl(value) {
    const parsed = new URL(value);
    if (parsed.username || parsed.password) {
        throw new Error(`credentials are not allowed in ${value}`);
    }
    parsed.hash = '';
    parsed.search = '';
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '';
    return parsed.toString().replace(/\/$/, '');
}
function normalizeHost(value) {
    return value.trim().toLowerCase();
}
function validateAllowedSourceHost(value) {
    if (!value) {
        throw new Error('approved source allowlist entries must not be empty');
    }
    if (value === 'localhost' || value.endsWith('.localhost')) {
        throw new Error('localhost is not allowed in approved source allowlist entries');
    }
    if ((0, node_net_1.isIP)(value)) {
        throw new Error('ip literal hosts are not allowed in approved source allowlist entries');
    }
    if (isPrivateHost(value)) {
        throw new Error('private hostnames are not allowed in approved source allowlist entries');
    }
    return value;
}
function readDelimitedEnv(value) {
    return (value ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
}
function readBooleanEnv(value, fallback) {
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
function isPrivateHost(hostname) {
    if (hostname === 'localhost')
        return true;
    if (hostname.endsWith('.local') || hostname.endsWith('.internal'))
        return true;
    return false;
}
function isPrivateIpLiteral(hostname) {
    const version = (0, node_net_1.isIP)(hostname);
    if (version === 4) {
        const octets = hostname.split('.').map((value) => Number(value));
        if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value))) {
            return false;
        }
        const [first, second] = octets;
        return (first === 10 ||
            (first === 172 && second >= 16 && second <= 31) ||
            (first === 192 && second === 168));
    }
    if (version === 6) {
        const normalized = hostname.toLowerCase();
        return normalized.startsWith('fc') || normalized.startsWith('fd');
    }
    return false;
}
async function parseMaybeJson(response) {
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('json')) {
        return undefined;
    }
    try {
        return await response.json();
    }
    catch {
        return undefined;
    }
}
async function readResponseText(response) {
    try {
        const text = await response.text();
        return text.trim().slice(0, 500) || response.statusText || 'unknown error';
    }
    catch {
        return response.statusText || 'unknown error';
    }
}
function readJobId(raw) {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const record = raw;
    const jobId = typeof record.job_id === 'string'
        ? record.job_id
        : typeof record.opId === 'string'
            ? record.opId
            : typeof record.taskId === 'string'
                ? record.taskId
                : undefined;
    return jobId?.trim() || undefined;
}
function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
function readSecretFile(path) {
    const trimmedPath = path?.trim();
    if (!trimmedPath || !(0, node_fs_1.existsSync)(trimmedPath)) {
        return undefined;
    }
    return (0, node_fs_1.readFileSync)(trimmedPath, 'utf8').trim();
}
