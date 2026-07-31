import { readFileSync } from 'node:fs';
import { fetchWithTimeoutAndRetry } from './internal-fetch';
import { throwRpcHttpException } from './rpc-http-error';

/**
 * Runtime Config Controller is the authority for a camera's stream policy. Topology
 * carries a mirror of it that is refreshed the other way round, so any surface that
 * needs the current decision reads it from here rather than from a projection.
 */
export type StreamPolicyCamera = {
  id?: string;
  cameraId?: string;
  agentId?: string;
  streamPolicy?: {
    sdEnabled?: boolean;
    aiHdEnabled?: boolean;
    sdMode?: 'always' | 'on_demand';
    aiHdDelivery?: 'cloud' | 'direct';
    // Both direct-feed authorization models are carried while one is retired; see the
    // MERGE NOTE in runtime-config-controller's authority-store.ts. The connector
    // enforces the ticket model, so the two peer-address fields are inert today.
    aiHdAllowedPeers?: string[];
    aiHdDirectAddress?: string;
    aiHdAllowedClients?: string[];
    version?: number;
    updatedAt?: number;
    updatedBy?: string;
    publication?: {
      status: 'pending' | 'published';
      attempts: number;
      nextAttemptAt?: string;
      publishedAt?: string;
      failureCode?:
        | 'downstream_unavailable'
        | 'downstream_denied'
        | 'downstream_rejected'
        | 'downstream_publication_failed';
    };
  };
  [key: string]: unknown;
};

export function runtimeConfigOwnerBaseUrl() {
  const value =
    process.env.RUNTIME_CONFIG_OWNER_BASE_URL?.trim() ||
    'http://runtime-config-controller:4012';
  const url = new URL(value);
  if (
    ![
      'http://runtime-config-controller:4012',
      'https://runtime-config-controller-tls:4443',
    ].includes(`${url.protocol}//${url.host}`)
  ) {
    throw new Error('runtime-config owner base is not allowlisted');
  }
  return value.replace(/\/+$/, '');
}

export function runtimeConfigOwnerToken() {
  const direct = process.env.RUNTIME_CONFIG_INTERNAL_TOKEN?.trim();
  if (direct) return direct;
  const file = process.env.RUNTIME_CONFIG_INTERNAL_TOKEN_FILE?.trim();
  const value = file ? readFileSync(file, 'utf8').trim() : '';
  if (!value) throw new Error('runtime-config owner token is not configured');
  return value;
}

export async function listAuthoritativeStreamPolicies(
  tenantId: string,
): Promise<StreamPolicyCamera[]> {
  try {
    const baseUrl = runtimeConfigOwnerBaseUrl();
    const response = await fetchWithTimeoutAndRetry(
      `${baseUrl}/runtime-config/camera-stream-policies/query`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-veyviz-internal-token': runtimeConfigOwnerToken(),
        },
        body: JSON.stringify({ tenantId }),
        timeoutMs: 5000,
        retries: 1,
        policy: { label: 'runtime-config owner', allowedBaseUrls: [baseUrl] },
      },
    );
    const payload = (await response.json()) as {
      ok?: boolean;
      result?: unknown;
      error?: string;
    };
    if (!response.ok || !payload.ok || !Array.isArray(payload.result)) {
      throw { statusCode: response.status, message: payload.error };
    }
    return payload.result as StreamPolicyCamera[];
  } catch (error) {
    return throwRpcHttpException(error, {
      fallbackMessage: 'camera stream policy read failed',
    });
  }
}

/**
 * Indexes policies by both the canonical record id and the short camera id, because
 * callers hold one or the other depending on which projection they came from.
 */
export function indexStreamPoliciesById(policies: StreamPolicyCamera[]) {
  const policyById = new Map<string, StreamPolicyCamera>();
  for (const policy of policies) {
    for (const id of [policy.id, policy.cameraId]) {
      if (typeof id === 'string' && id.trim())
        policyById.set(id.trim(), policy);
    }
  }
  return policyById;
}
