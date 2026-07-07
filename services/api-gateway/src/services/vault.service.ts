import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { fetchWithTimeoutAndRetry } from '../common/internal-fetch';
import { resolveAllowlistedBaseUrl } from '../common/outbound-target-policy';

type SignedUrlPayload = {
  url: string;
  exp: number;
};

type CacheEntry<V> = {
  value: V;
  expiresAt: number;
};

class TTLCache<K, V> {
  private readonly store = new Map<K, CacheEntry<V>>();

  constructor(private readonly ttlMs: number) {}

  get(key: K) {
    const entry = this.store.get(key);
    if (!entry) {
      return undefined;
    }

    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }

    return entry.value;
  }

  set(key: K, value: V) {
    const expiresAt = Date.now() + this.ttlMs;
    this.store.set(key, { value, expiresAt });
  }
}

@Injectable()
export class VaultService {
  private readonly baseUrl: string | undefined;
  private readonly token: string | undefined;
  private readonly defaultTtlSec: number;
  private readonly cache: TTLCache<string, SignedUrlPayload>;
  private readonly mockEnabled: boolean;
  private readonly mockUrl: string | undefined;

  constructor() {
    this.baseUrl = process.env.VAULT_BASE_URL
      ? resolveAllowlistedBaseUrl(
          'vault signing',
          [process.env.VAULT_BASE_URL],
          process.env.VAULT_BASE_URL,
          [process.env.VAULT_BASE_URL],
        )
      : undefined;
    this.token = process.env.VAULT_TOKEN || undefined;
    this.defaultTtlSec = this.parsePositiveInt(
      process.env.SIGNED_URL_TTL_SECONDS,
      300,
    );
    this.mockEnabled = /^true$/i.test(process.env.VAULT_MOCK ?? '');
    this.mockUrl = process.env.VAULT_MOCK_URL || undefined;
    const cacheTtlSeconds = this.parsePositiveInt(
      process.env.SIGNED_URL_CACHE_TTL_SECONDS,
      30,
    );
    this.cache = new TTLCache<string, SignedUrlPayload>(cacheTtlSeconds * 1000);
  }

  async getSignedUrl(vaultKey: string, ttlSec?: number) {
    const effectiveTtlSec = this.normalizeTtl(ttlSec);
    const cacheKey = `${vaultKey}:${effectiveTtlSec}`;
    const now = Date.now();

    const cached = this.cache.get(cacheKey);
    if (cached && cached.exp > now) {
      return cached;
    }

    const payload = this.mockEnabled
      ? this.createMockSignedUrl(vaultKey, effectiveTtlSec)
      : await this.requestVaultSignedUrl(vaultKey, effectiveTtlSec);

    if (payload.exp <= now) {
      throw new InternalServerErrorException(
        'Received expired signed URL from Vault',
      );
    }

    this.cache.set(cacheKey, payload);
    return payload;
  }

  private createMockSignedUrl(
    vaultKey: string,
    ttlSec: number,
  ): SignedUrlPayload {
    if (!this.mockUrl) {
      throw new InternalServerErrorException(
        'VAULT_MOCK_URL must be configured when VAULT_MOCK is enabled',
      );
    }

    const exp = Date.now() + ttlSec * 1000;
    const url = `${this.mockUrl}?key=${encodeURIComponent(
      vaultKey,
    )}&exp=${exp}`;

    return { url, exp };
  }

  private async requestVaultSignedUrl(
    vaultKey: string,
    ttlSec: number,
  ): Promise<SignedUrlPayload> {
    if (!this.baseUrl) {
      throw new InternalServerErrorException(
        'VAULT_BASE_URL is not configured',
      );
    }

    if (!this.token) {
      throw new InternalServerErrorException('VAULT_TOKEN is not configured');
    }

    const response = await fetchWithTimeoutAndRetry(`${this.baseUrl}/sign`, {
      method: 'POST',
      policy: {
        label: 'vault signing',
        allowedBaseUrls: [this.baseUrl],
      },
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify({
        key: vaultKey,
        ttl: ttlSec,
      }),
      timeoutMs: Number(process.env.VAULT_REQUEST_TIMEOUT_MS ?? 5000),
      retries: Number(process.env.VAULT_REQUEST_RETRIES ?? 1),
    });

    if (!response.ok) {
      throw new InternalServerErrorException(
        `Vault signing failed with status ${response.status}`,
      );
    }

    const json = (await response.json()) as Partial<SignedUrlPayload>;

    if (
      !json?.url ||
      typeof json.url !== 'string' ||
      typeof json.exp !== 'number'
    ) {
      throw new InternalServerErrorException(
        'Vault signing response payload is invalid',
      );
    }

    return {
      url: json.url,
      exp: json.exp,
    };
  }

  private normalizeTtl(ttlSec?: number) {
    if (ttlSec && Number.isFinite(ttlSec) && ttlSec > 0) {
      return Math.floor(ttlSec);
    }

    return this.defaultTtlSec;
  }

  private parsePositiveInt(value: string | undefined, fallback: number) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return fallback;
    }

    return Math.floor(parsed);
  }
}
