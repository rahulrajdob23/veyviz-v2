import { existsSync, readFileSync } from 'node:fs';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

type AuthSessionEventInput = {
  tenantId: string;
  actorId: string;
  action: string;
  decision?: 'allow' | 'deny';
  reason?: string;
  context?: Record<string, unknown>;
  sourceIp?: string;
  userAgent?: string;
};

const INTERNAL_TOKEN_FILE_KEYS = ['INTERNAL_SERVICE_TOKEN_FILE', 'SESSION_HISTORY_INTERNAL_TOKEN_FILE'];

export async function recordAuthSessionEvent(input: AuthSessionEventInput): Promise<void> {
  const token = readInternalToken();
  if (!token) {
    return;
  }
  const tenantId = input.tenantId?.trim();
  const actorId = input.actorId?.trim();
  const action = input.action?.trim();
  if (!tenantId || !actorId || !action) {
    return;
  }

  try {
    await fetch(`${resolveCoreApiBase()}/api/internal/audit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-token': token,
      },
      body: JSON.stringify({
        tenantId,
        actorId,
        action,
        decision: input.decision ?? 'allow',
        reason: input.reason,
        context: input.context,
        sourceIp: input.sourceIp,
        userAgent: input.userAgent,
        writeSource: 'next-auth',
      }),
      cache: 'no-store',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[auth-session-history] audit write skipped: ${message}`);
  }
}

function readInternalToken() {
  const direct = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (direct) {
    return direct;
  }
  for (const key of INTERNAL_TOKEN_FILE_KEYS) {
    const filePath = process.env[key]?.trim();
    if (!filePath || !existsSync(filePath)) {
      continue;
    }
    const value = readFileSync(filePath, 'utf8').trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}
