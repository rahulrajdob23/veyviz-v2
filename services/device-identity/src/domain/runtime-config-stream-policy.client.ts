import { Injectable } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';

const ALLOWED_BASE_URLS = [
  'http://runtime-config-controller:4012',
  'https://runtime-config-controller-tls:4443',
];

export type StreamPolicyRepublishResult = {
  ok: boolean;
  republishedCameras?: number;
  reason?: string;
};

/**
 * Asks the runtime-config owner to republish the camera stream policies affected by a
 * service-client certificate revocation, so a connector holding a per-camera allowed-client list
 * drops the revoked client without waiting for the next unrelated policy write.
 *
 * This is an accelerator, not the revocation authority: the certificate store is, and the hub
 * refuses to mint a further read ticket the moment the certificate is revoked. Every failure is
 * therefore reported rather than thrown, so a runtime-config outage can never leave a certificate
 * un-revoked — but it is reported, not swallowed, so "the revoke did not reach the site" is
 * visible in the response instead of silent.
 */
@Injectable()
export class RuntimeConfigStreamPolicyClient {
  async republishForServiceClient(
    tenantId: string,
    clientId: string,
  ): Promise<StreamPolicyRepublishResult> {
    const token = this.token();
    if (!token) return { ok: false, reason: 'runtime_config_token_unavailable' };
    const base = this.baseUrl();
    if (!base) return { ok: false, reason: 'runtime_config_base_not_allowlisted' };
    let response: Response;
    try {
      response = await fetch(`${base}/runtime-config/camera-stream-policies/republish`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-token': token },
        body: JSON.stringify({
          tenantId,
          clientId,
          reason: 'service_client_certificate_revoked',
        }),
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(this.timeoutMs()),
      });
    } catch {
      return { ok: false, reason: 'runtime_config_unreachable' };
    }
    if (!response.ok) return { ok: false, reason: `runtime_config_rejected_${response.status}` };
    return { ok: true, republishedCameras: await this.republishedCameras(response) };
  }

  private async republishedCameras(response: Response) {
    try {
      const payload = (await response.json()) as { result?: { republishedCameras?: unknown } };
      const count = Number(payload?.result?.republishedCameras ?? 0);
      return Number.isFinite(count) && count >= 0 ? Math.trunc(count) : 0;
    } catch {
      return 0;
    }
  }

  private token() {
    const file = process.env.RUNTIME_CONFIG_INTERNAL_TOKEN_FILE?.trim();
    if (file) return existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
    return process.env.RUNTIME_CONFIG_INTERNAL_TOKEN?.trim() ?? '';
  }

  private baseUrl() {
    const configured = (
      process.env.RUNTIME_CONFIG_INTERNAL_BASE_URL || 'http://runtime-config-controller:4012'
    )
      .trim()
      .replace(/\/+$/, '');
    return ALLOWED_BASE_URLS.includes(configured) ? configured : '';
  }

  private timeoutMs() {
    const parsed = Number(process.env.RUNTIME_CONFIG_INTERNAL_TIMEOUT_MS ?? 3_000);
    return Number.isFinite(parsed) ? Math.max(500, Math.min(10_000, Math.floor(parsed))) : 3_000;
  }
}
