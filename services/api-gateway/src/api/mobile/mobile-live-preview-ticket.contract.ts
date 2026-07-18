import type { RequestUser } from '../../auth/types';

export const MOBILE_LIVE_PREVIEW_TICKET_ISSUER = Symbol(
  'MOBILE_LIVE_PREVIEW_TICKET_ISSUER',
);

export interface MobileLivePreviewTicketIssuer {
  issue(
    user: RequestUser | undefined,
    scope: 'sd',
    ttlMs: undefined,
    sourceIp: string | undefined,
    target: { agentId: string; cameraId: string },
  ): Promise<{ ticket: string; expiresInMs: number }>;
}
