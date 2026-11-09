import { Injectable } from '@nestjs/common';
import { createRemoteJWKSet, importSPKI, jwtVerify, type JWTVerifyOptions } from 'jose';
import type { RecordingManualActionActor } from './recording-cleanup-authorizer.service';

@Injectable()
export class RecordingHumanActionVerifier {
  private keys?: ReturnType<typeof createRemoteJWKSet>;
  private publicKey?: { pem: string; value: ReturnType<typeof importSPKI> };
  async verify(actor: RecordingManualActionActor, tenantId: string, resourceId: string, purpose: 'recording.delete' | 'recording.retention.configure') {
    const issuer = process.env.RTSP_PUBLISH_JWT_ISSUER?.trim();
    const url = process.env.RTSP_AUTH_JWKS_URL?.trim();
    const pem = process.env.RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM?.trim().replace(/\\n/g, '\n');
    if (!issuer || (!pem && !url) || !actor.assertion || actor.assertion.length > 8192) throw new Error('Human action proof unavailable');
    let key: Awaited<ReturnType<typeof importSPKI>> | ReturnType<typeof createRemoteJWKSet>;
    if (pem) {
      if (this.publicKey?.pem !== pem) this.publicKey = { pem, value: importSPKI(pem, 'RS256') };
      key = await this.publicKey.value;
    } else {
      const endpoint = new URL(url!);
      if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error('Human action verifier configuration invalid');
      this.keys ??= createRemoteJWKSet(endpoint, { timeoutDuration: 2_000, cooldownDuration: 30_000 });
      key = this.keys;
    }
    const options: JWTVerifyOptions = { issuer, audience: 'veyviz-recording-actions', algorithms: ['RS256'], clockTolerance: 0, maxTokenAge: '30s' };
    // jose has separate overloads for a concrete key and an asynchronous key resolver.
    const { payload } = typeof key === 'function'
      ? await jwtVerify(actor.assertion, key, options)
      : await jwtVerify(actor.assertion, key, options);
    const requestedBy = payload.requestedBy as { sub?: unknown; principalType?: unknown } | undefined;
    const principalIds = [...new Set([actor.principalId, ...(actor.principalIds ?? [])])].sort();
    if (payload.ticketKind !== 'recording_manual_action' || payload.purpose !== purpose || payload.tenantId !== tenantId ||
      payload.resourceId !== resourceId || payload.sourceIp !== actor.sourceIp || payload.sub !== actor.principalId || requestedBy?.sub !== actor.principalId || requestedBy?.principalType !== 'user' ||
      !payload.jti || !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) || payload.exp! - payload.iat! > 30 || payload.exp! <= payload.iat! ||
      payload.exp! * 1000 !== actor.authorizedUntil || payload.idempotencyKey !== (actor.idempotencyKey ?? 'default') ||
      !Array.isArray(payload.principalIds) || JSON.stringify(payload.principalIds) !== JSON.stringify(principalIds)) throw new Error('Human action proof does not match request');
  }
}
