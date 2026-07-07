import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveCoreApiBase();
const MAX_REPORT_WINDOW_MS = 366 * 24 * 60 * 60 * 1000;

type ErrorResponse = { error: string };

const optionalTrimmedString = (max: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' ? value.trim() || undefined : value),
    z.string().max(max).optional(),
  );

const ReportEmailSchema = z
  .string()
  .trim()
  .email()
  .max(320)
  .transform((value) => value.toLowerCase());

const ReportEmailListSchema = z
  .array(ReportEmailSchema)
  .max(100)
  .transform((values) => Array.from(new Set(values)));

const sameStringSet = (left?: string[], right?: string[]) =>
  [...(left ?? [])].sort().join('|') === [...(right ?? [])].sort().join('|');

const ReportRunSchema = z
  .object({
    windowMs: z.coerce.number().int().positive().max(MAX_REPORT_WINDOW_MS).optional(),
    site: optionalTrimmedString(120),
    email: z.boolean().optional(),
    recipients: ReportEmailListSchema.optional(),
    delivery: z
      .object({
        email: z
          .object({
            enabled: z.boolean().optional(),
            recipients: ReportEmailListSchema.optional(),
            useConfiguredRecipients: z.boolean().optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    context: z
      .object({
        source: optionalTrimmedString(64),
        trigger: optionalTrimmedString(64),
        reason: optionalTrimmedString(240),
        requestedBy: optionalTrimmedString(120),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const nestedEnabled = value.delivery?.email?.enabled;
    if (
      value.email !== undefined &&
      nestedEnabled !== undefined &&
      value.email !== nestedEnabled
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'email and delivery.email.enabled must match when both are provided',
        path: ['delivery', 'email', 'enabled'],
      });
    }

    const nestedRecipients = value.delivery?.email?.recipients;
    if (
      value.recipients !== undefined &&
      nestedRecipients !== undefined &&
      !sameStringSet(value.recipients, nestedRecipients)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'recipients and delivery.email.recipients must match when both are provided',
        path: ['delivery', 'email', 'recipients'],
      });
    }
  });

async function ensureAuthenticated(
  req: NextRequest,
): Promise<string | NextResponse<ErrorResponse>> {
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }
  return auth.accessToken;
}

function invalidPayloadResponse(error: z.ZodError | SyntaxError) {
  return NextResponse.json(
    {
      error: 'Invalid report run payload',
      details:
        error instanceof z.ZodError ? error.flatten() : { formErrors: ['Malformed JSON body'] },
    },
    { status: 400 },
  );
}

async function parseRunBody(req: NextRequest) {
  const rawBody = (await req.text()).trim();
  const raw = rawBody ? JSON.parse(rawBody) : {};
  const parsed = ReportRunSchema.safeParse(raw);
  if (!parsed.success) {
    throw parsed.error;
  }
  return parsed.data;
}

async function proxyJsonResponse(upstream: Response): Promise<NextResponse<unknown>> {
  const payloadText = await upstream.text();
  return new NextResponse(payloadText, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json',
      'cache-control': 'no-store',
    },
  });
}

export async function POST(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const accessToken = await ensureAuthenticated(req);
  if (typeof accessToken === 'object') return accessToken;

  let body: z.infer<typeof ReportRunSchema>;
  try {
    body = await parseRunBody(req);
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return invalidPayloadResponse(error);
    }
    throw error;
  }

  const upstream = await fetch(`${API_BASE}/api/reports/run`, {
    method: 'POST',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    }),
    body: JSON.stringify(body),
  });

  return proxyJsonResponse(upstream);
}
