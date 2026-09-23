import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';

@Injectable()
export class SignalingPublisherControlClient {
  async listAiSessions(tenantId: string) {
    const result = await this.request('/ai-sessions/list', { tenantId });
    if (!Array.isArray(result) || result.length > 500) throw new BadGatewayException('invalid AI session inventory');
    return result as Array<{ clientId: string }>;
  }

  reconcileAiCertificates(tenantId: string, eventId: string, invalidations: Array<{ clientId: string; revokedAt: number }>) {
    return this.request('/ai-sessions/reconcile-certificates', { tenantId, eventId, invalidations });
  }
  issueTickets(input: Record<string, unknown>) {
    return this.request('/publisher/tickets', input);
  }

  kickPublishers(tenantId: string, deviceId: string, paths: string[]) {
    return this.request('/publisher/kick', { tenantId, deviceId, paths });
  }

  private async request(path: string, body: Record<string, unknown>) {
    const file = process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const token = file
      ? existsSync(file)
        ? readFileSync(file, 'utf8').trim()
        : ''
      : process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN?.trim();
    if (!token)
      throw new ServiceUnavailableException('publisher control authentication unavailable');
    const base = this.baseUrl();
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-token': token },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(this.timeoutMs()),
      });
    } catch {
      throw new ServiceUnavailableException('publisher control owner unavailable');
    }
    const payload = await this.payload(response);
    if (!response.ok) this.throwMapped(response.status, payload.error);
    if (!('data' in payload) || !payload.data || typeof payload.data !== 'object') {
      throw new BadGatewayException('publisher control owner returned an invalid response');
    }
    return payload.data as Record<string, unknown>;
  }

  private baseUrl() {
    const configured = (process.env.SIGNALING_INTERNAL_BASE_URL || 'http://signaling:5000')
      .trim()
      .replace(/\/$/, '');
    const allowed = (process.env.SIGNALING_INTERNAL_ALLOWED_BASE_URLS || 'http://signaling:5000')
      .split(',')
      .map((value) => value.trim().replace(/\/$/, ''))
      .filter(Boolean);
    if (!allowed.includes(configured)) {
      throw new ServiceUnavailableException('publisher control owner endpoint is not allowlisted');
    }
    return `${configured}/internal/live-control`;
  }

  private timeoutMs() {
    const parsed = Number(process.env.LIVE_CONTROL_INTERNAL_TIMEOUT_MS ?? 3_000);
    return Number.isFinite(parsed) ? Math.max(500, Math.min(10_000, Math.floor(parsed))) : 3_000;
  }

  private async payload(response: Response) {
    try {
      return (await response.json()) as Record<string, unknown>;
    } catch {
      return {} as Record<string, unknown>;
    }
  }

  private throwMapped(status: number, error: unknown): never {
    const message =
      typeof error === 'string' && error.trim() ? error.trim() : 'publisher control request failed';
    if (status === 400) throw new BadRequestException(message);
    if (status === 401) throw new UnauthorizedException(message);
    if (status === 403) throw new ForbiddenException(message);
    if (status === 503) throw new ServiceUnavailableException(message);
    throw new BadGatewayException(message);
  }
}
