import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import crypto from 'node:crypto';
import { MediaService } from '../media/media.service';
import { RecordingsService } from '../recordings/recordings.service';
import type { RequestUser } from '../../auth/types';

type MobilePlaybackEnvelope<T = Record<string, unknown> | null> = {
  data: T;
  meta: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
};

type RecordingPlaybackTokenPayload = {
  aud: 'mobile-recording-playback';
  sub: string;
  tenant: string;
  recordingId: string;
  cameraId?: string;
  variant: 'mp4-proxy';
  iat: number;
  exp: number;
  jti: string;
};

type RecordingMetadata = {
  id?: string;
  recordingId?: string;
  tenantId?: string;
  cameraId?: string;
};

type MobileMediaResult = Awaited<ReturnType<MediaService['streamRecordingClip']>>;

const TOKEN_HEADER = {
  alg: 'HS256',
  typ: 'JWT',
} as const;

@Injectable()
export class MobileRecordingPlaybackService {
  constructor(
    private readonly recordings: RecordingsService,
    private readonly media: MediaService,
  ) {}

  async issuePlaybackToken(
    recordingId: string,
    body: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<MobilePlaybackEnvelope> {
    const secret = recordingPlaybackSecret();
    if (!secret) {
      return mobileError(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        'Mobile recording playback signing is not configured.',
      );
    }
    const subject = normalize(user?.sub);
    if (!subject) {
      return mobileError(
        'MOBILE_UNAUTHENTICATED',
        'Authentication is required for recording playback.',
      );
    }

    const target = await this.resolveRecording(
      recordingId,
      tenantId,
      user,
      sourceIp,
    );
    if (!target) {
      return mobileError(
        'MOBILE_NOT_FOUND',
        'Recording is not available for mobile playback.',
      );
    }

    const ttlSec = playbackTokenTtlSec(body.ttlSeconds);
    const token = issueSignedToken({
      sub: subject,
      tenant: tenantId,
      recordingId: target.recordingId,
      cameraId: target.cameraId,
      ttlSec,
      secret,
    });

    return {
      data: {
        token: token.token,
        tokenType: 'veyviz-mobile-recording-playback',
        recordingId: target.recordingId,
        cameraId: target.cameraId,
        playbackStatus: 'ready',
        playbackVariant: 'mp4-proxy',
        expiresAt: new Date(token.exp * 1000).toISOString(),
        expiresInSec: Math.max(0, token.exp - Math.floor(Date.now() / 1000)),
      },
      meta: {
        action: 'recording_playback_token_issued',
      },
    };
  }

  async streamPlaybackClip(input: {
    recordingId: string;
    tenantId: string;
    user?: RequestUser;
    sourceIp?: string;
    rangeHeader?: string;
    playbackToken?: string;
  }): Promise<MobileMediaResult> {
    const token = verifyRecordingPlaybackToken(input.playbackToken);
    const subject = normalize(input.user?.sub);
    if (!subject) {
      throw new UnauthorizedException('recording playback requires auth');
    }
    if (token.sub !== subject) {
      throw new ForbiddenException('recording playback token subject mismatch');
    }
    if (token.tenant !== normalize(input.tenantId)) {
      throw new ForbiddenException('recording playback token tenant mismatch');
    }
    if (token.recordingId !== normalize(input.recordingId)) {
      throw new ForbiddenException('recording playback token recording mismatch');
    }

    return this.media.streamRecordingClip({
      recordingId: input.recordingId,
      tenantId: input.tenantId,
      user: input.user,
      sourceIp: input.sourceIp,
      rangeHeader: input.rangeHeader,
    });
  }

  private async resolveRecording(
    recordingId: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const requested = normalize(recordingId);
    if (!isSafeResourceId(requested)) {
      return null;
    }
    const result = await this.recordings.getMetadataForForensics(
      requested,
      tenantId,
      user,
      sourceIp,
    );
    const data = object((result as { data?: unknown }).data ?? result) as RecordingMetadata;
    const resolvedId = normalize(data.recordingId) || normalize(data.id);
    const resultTenant = normalize(data.tenantId);
    if (!resolvedId || resolvedId !== requested) {
      return null;
    }
    if (resultTenant && resultTenant !== normalize(tenantId)) {
      return null;
    }
    return {
      recordingId: resolvedId,
      cameraId: normalize(data.cameraId) || undefined,
    };
  }
}

function issueSignedToken(input: {
  sub: string;
  tenant: string;
  recordingId: string;
  cameraId?: string;
  ttlSec: number;
  secret: string;
}) {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + input.ttlSec;
  const payload: RecordingPlaybackTokenPayload = {
    aud: 'mobile-recording-playback',
    sub: input.sub,
    tenant: input.tenant,
    recordingId: input.recordingId,
    cameraId: input.cameraId,
    variant: 'mp4-proxy',
    iat,
    exp,
    jti: crypto.randomUUID(),
  };
  const encodedHeader = base64Url(JSON.stringify(TOKEN_HEADER));
  const encodedPayload = base64Url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = base64Url(
    crypto.createHmac('sha256', input.secret).update(signingInput).digest(),
  );
  return {
    token: `${signingInput}.${signature}`,
    exp,
  };
}

function verifyRecordingPlaybackToken(token: unknown): RecordingPlaybackTokenPayload {
  const secret = recordingPlaybackSecret();
  const raw = typeof token === 'string' ? token.trim() : '';
  if (!secret || !raw) {
    throw new UnauthorizedException('recording playback token is required');
  }
  const parts = raw.split('.');
  if (parts.length !== 3) {
    throw new UnauthorizedException('recording playback token is invalid');
  }
  const [encodedHeader, encodedPayload, signature] = parts;
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expected = base64Url(
    crypto.createHmac('sha256', secret).update(signingInput).digest(),
  );
  if (!timingSafeEqual(signature, expected)) {
    throw new UnauthorizedException('recording playback token is invalid');
  }
  let payload: RecordingPlaybackTokenPayload;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as RecordingPlaybackTokenPayload;
  } catch {
    throw new UnauthorizedException('recording playback token is invalid');
  }
  if (
    payload.aud !== 'mobile-recording-playback' ||
    payload.variant !== 'mp4-proxy' ||
    !isSafeResourceId(payload.sub) ||
    !isSafeResourceId(payload.tenant) ||
    !isSafeResourceId(payload.recordingId)
  ) {
    throw new UnauthorizedException('recording playback token is invalid');
  }
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(payload.exp) || payload.exp <= now) {
    throw new UnauthorizedException('recording playback token is expired');
  }
  return payload;
}

function timingSafeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function recordingPlaybackSecret() {
  return (
    process.env.MOBILE_RECORDING_PLAYBACK_TOKEN_SECRET?.trim() ||
    process.env.MOBILE_STREAM_TOKEN_SECRET?.trim() ||
    process.env.LIVE_STREAM_TOKEN_SECRET?.trim() ||
    ''
  );
}

function playbackTokenTtlSec(value: unknown) {
  const configured = Number(value ?? process.env.MOBILE_RECORDING_PLAYBACK_TOKEN_TTL_SEC);
  if (!Number.isFinite(configured)) {
    return 60;
  }
  return Math.max(15, Math.min(300, Math.floor(configured)));
}

function isSafeResourceId(value: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,199}$/.test(value.trim());
}

function object(value: unknown) {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function normalize(value?: string) {
  return value?.trim() ?? '';
}

function base64Url(input: Buffer | string) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function mobileError(code: string, message: string): MobilePlaybackEnvelope<null> {
  return {
    data: null,
    error: {
      code,
      message,
      retryable: false,
    },
    meta: {},
  };
}
