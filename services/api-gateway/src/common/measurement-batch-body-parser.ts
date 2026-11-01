import * as bodyParser from 'body-parser';
import type { RequestHandler } from 'express';
import { MEASUREMENT_V2_LIMITS } from '@veyviz/shared/dist/domain/measurement-v2';

export function createMeasurementBatchBodyParser(): RequestHandler {
  const parse = bodyParser.json({ limit: MEASUREMENT_V2_LIMITS.maxHttpBatchBytes, inflate: false });
  return (request, response, next) => {
    if (request.method === 'POST' && request.path.toLowerCase().replace(/\/+$/, '') === '/api/topology/measurement-frames/v2/batch') {
      if (!request.is('application/json')) { response.status(415).json({ message: 'Measurement batches require JSON' }); return; }
      return parse(request, response, next);
    }
    next();
  };
}
