import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

export type MetaDeliveryStatus = {
  providerMessageId: string;
  recipientId: string;
  state: 'accepted' | 'delivered' | 'read' | 'failed';
  occurredAt: Date;
  errorCode?: number;
};

function secret(name: string, env: NodeJS.ProcessEnv) {
  const path = env[`${name}_FILE`]?.trim();
  try {
    const value = (path ? readFileSync(path, 'utf8') : env[name])?.trim();
    if (value) return value;
  } catch {
    /* Report configuration failure without exposing the secret or path. */
  }
  throw new ServiceUnavailableException(
    'Meta webhook verification configuration is unavailable',
  );
}

function enabled(env: NodeJS.ProcessEnv) {
  if (env.META_WEBHOOK_ENABLED !== 'true')
    throw new ServiceUnavailableException('Meta webhook is disabled');
}

export function verifyMetaChallenge(
  input: Record<string, unknown>,
  env: NodeJS.ProcessEnv = process.env,
) {
  enabled(env);
  const expected = createHash('sha256')
    .update(secret('META_WEBHOOK_VERIFY_TOKEN', env))
    .digest();
  const token = typeof input.token === 'string' ? input.token : '';
  const supplied = createHash('sha256').update(token).digest();
  if (
    input.mode !== 'subscribe' ||
    !token ||
    !timingSafeEqual(expected, supplied)
  )
    throw new ForbiddenException('Meta webhook verification failed');
  if (
    typeof input.challenge !== 'string' ||
    !input.challenge ||
    input.challenge.length > 200 ||
    /[\r\n]/.test(input.challenge)
  )
    throw new BadRequestException('Meta webhook challenge is invalid');
  return { challenge: input.challenge };
}

const statusSchema = z.object({
  id: z.string().min(1).max(512),
  recipient_id: z.string().regex(/^\d{7,15}$/),
  status: z.enum(['sent', 'delivered', 'read', 'failed']),
  timestamp: z.string().regex(/^\d{10,12}$/),
  errors: z
    .array(z.object({ code: z.number().int().nonnegative() }))
    .max(20)
    .optional(),
});
const bodySchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              field: z.string(),
              value: z
                .object({
                  metadata: z
                    .object({ phone_number_id: z.string() })
                    .optional(),
                  statuses: z.array(statusSchema).max(100).optional(),
                })
                .passthrough(),
            }),
          )
          .max(100),
      }),
    )
    .max(100),
});

export function verifyMetaStatuses(
  input: { rawBodyBase64?: unknown; signature?: unknown },
  env: NodeJS.ProcessEnv = process.env,
  now = Date.now(),
): MetaDeliveryStatus[] {
  enabled(env);
  if (
    typeof input.rawBodyBase64 !== 'string' ||
    input.rawBodyBase64.length > 90_000
  )
    throw new BadRequestException('Meta webhook body is invalid');
  const body = Buffer.from(input.rawBodyBase64, 'base64');
  if (
    !body.length ||
    body.length > 64 * 1024 ||
    body.toString('base64') !== input.rawBodyBase64
  )
    throw new BadRequestException('Meta webhook body is invalid');
  const match =
    typeof input.signature === 'string' &&
    /^sha256=([0-9a-f]{64})$/i.exec(input.signature);
  if (!match) throw new ForbiddenException('Meta webhook signature is invalid');
  const expected = createHmac('sha256', secret('META_APP_SECRET', env))
    .update(body)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(match[1], 'hex')))
    throw new ForbiddenException('Meta webhook signature is invalid');
  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(JSON.parse(body.toString('utf8')));
  } catch {
    throw new BadRequestException('Meta webhook payload is invalid');
  }
  const phoneId = secret('META_PHONE_NUMBER_ID', env);
  const statuses: MetaDeliveryStatus[] = [];
  for (const entry of parsed.entry)
    for (const change of entry.changes) {
      if (!change.value.statuses?.length) continue;
      if (
        change.field !== 'messages' ||
        change.value.metadata?.phone_number_id !== phoneId
      )
        throw new ForbiddenException('Meta webhook phone scope does not match');
      for (const status of change.value.statuses) {
        const occurredAt = new Date(Number(status.timestamp) * 1000);
        if (
          !Number.isFinite(occurredAt.getTime()) ||
          occurredAt.getTime() > now + 300_000
        )
          throw new BadRequestException('Meta status timestamp is invalid');
        statuses.push({
          providerMessageId: status.id,
          recipientId: status.recipient_id,
          state: status.status === 'sent' ? 'accepted' : status.status,
          occurredAt,
          errorCode: status.errors?.[0]?.code,
        });
      }
    }
  return statuses;
}
