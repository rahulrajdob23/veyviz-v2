import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Request } from 'express';

const INTERNAL_TOKEN_HEADER = 'x-internal-token';

@Injectable()
export class LiveTranscoderInternalGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<
        Request & { headers: Record<string, string | string[] | undefined> }
      >();
    const expected = this.readExpectedToken();
    if (!expected) {
      throw new UnauthorizedException(
        'LIVE_VIDEO_INTERNAL_SERVICE_TOKEN is not configured',
      );
    }
    const provided = this.extractHeader(req.headers[INTERNAL_TOKEN_HEADER]);
    if (!provided || !this.matches(provided, expected)) {
      throw new ForbiddenException('live transcoder token required');
    }
    return true;
  }

  private matches(provided: string, expected: string) {
    const providedBytes = Buffer.from(provided);
    const expectedBytes = Buffer.from(expected);
    return (
      providedBytes.length === expectedBytes.length &&
      timingSafeEqual(providedBytes, expectedBytes)
    );
  }

  private readExpectedToken() {
    const inline = process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN?.trim();
    if (inline) return inline;
    const path = process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    if (!path) return '';
    try {
      return readFileSync(path, 'utf8').trim();
    } catch {
      return '';
    }
  }

  private extractHeader(value: string | string[] | undefined) {
    const candidate = Array.isArray(value) ? value[0] : value;
    return typeof candidate === 'string' ? candidate.trim() : undefined;
  }
}
