import * as bodyParser from 'body-parser';
import type { RequestHandler } from 'express';

export function createSdpBodyParser(): RequestHandler {
  return bodyParser.raw({ type: 'application/sdp', limit: '1mb' });
}
