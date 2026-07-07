import { RpcException } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';

export function requireInternalServiceToken(
  payload: { internalToken?: string } | undefined,
  serviceName: string,
) {
  const expected = readInternalServiceToken();
  if (!expected) {
    throw new RpcException({
      statusCode: 500,
      message: `INTERNAL_SERVICE_TOKEN is required for ${serviceName}.`,
    });
  }
  if (!payload?.internalToken || payload.internalToken !== expected) {
    throw new RpcException({
      statusCode: 401,
      message: 'unauthorized internal service call',
    });
  }
}

function readInternalServiceToken() {
  const inline = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (inline) return inline;
  const filePath = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  if (filePath && existsSync(filePath)) {
    return readFileSync(filePath, 'utf8').trim();
  }
  return undefined;
}
