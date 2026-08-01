import { z } from 'zod';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { CANONICAL_PERMISSION_CATALOG } from '@veyviz/shared/dist/domain/permission-catalog';

const PermissionIdPartSchema = z
  .string()
  .trim()
  .min(1)
  .regex(/^[a-z][a-z0-9_-]*$/, 'Use lowercase letters, numbers, _ and - only');

const parseCanonicalPermission = (
  key: string,
): { service: string; resource: string; action: string } | null => {
  const parts = key
    .trim()
    .toLowerCase()
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length !== 3) return null;
  const [service, resource, action] = parts;
  if (!PermissionIdPartSchema.safeParse(service).success) return null;
  if (!PermissionIdPartSchema.safeParse(resource).success) return null;
  if (!PermissionIdPartSchema.safeParse(action).success) return null;
  return { service, resource, action };
};

const isKnownCanonicalPermission = (
  service: string,
  resource: string,
  action: string,
) => {
  // The catalog is declared `as const`, so indexing it with a runtime string would
  // otherwise be an implicit `any` — on the path that decides which permission keys
  // are legitimate. Annotate (not cast) so the lookups below stay compiler-checked.
  const catalog: Record<string, Record<string, readonly string[]> | undefined> =
    CANONICAL_PERMISSION_CATALOG;
  const resources = catalog[service];
  if (!resources) return false;
  const actions = resources[resource];
  if (!actions) return false;
  return actions.includes(action);
};

const allowLegacyPermissionKeys = () =>
  process.env.IAM_ALLOW_LEGACY_PERMISSION_KEYS === 'true';

export const PermissionUpsertSchema = z
  .object({
    key: z.string().trim().min(1).optional(),
    service: PermissionIdPartSchema.optional(),
    resource: PermissionIdPartSchema.optional(),
    description: z.string().optional(),
    resourceType: z.string().optional(),
    action: PermissionIdPartSchema.optional(),
  })
  .refine(
    (input) =>
      Boolean(
        input.key ||
          (input.service?.trim() &&
            input.resource?.trim() &&
            input.action?.trim()),
      ),
    {
      message:
        'Provide permission ID directly, or provide service/resource/action to generate one',
    },
  )
  .superRefine((input, ctx) => {
    const allowLegacy = allowLegacyPermissionKeys();
    const key = input.key?.trim().toLowerCase() ?? '';
    const parsedFromKey = key ? parseCanonicalPermission(key) : null;

    if (key && !parsedFromKey && !allowLegacy) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Permission ID must be service.resource.action when legacy keys are disabled',
        path: ['key'],
      });
      return;
    }

    const canonical =
      input.service && input.resource && input.action
        ? {
            service: input.service.trim().toLowerCase(),
            resource: input.resource.trim().toLowerCase(),
            action: input.action.trim().toLowerCase(),
          }
        : parsedFromKey;

    if (!canonical) return;
    if (
      !isKnownCanonicalPermission(
        canonical.service,
        canonical.resource,
        canonical.action,
      )
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unknown permission combination: ${canonical.service}.${canonical.resource}.${canonical.action}`,
        path: input.service ? ['service'] : ['key'],
      });
    }
  });

export type PermissionUpsertInput = z.infer<typeof PermissionUpsertSchema>;

export const RoleUpsertSchema = z
  .object({
    id: z.string().optional(),
    name: z
      .string()
      .trim()
      .min(3)
      .max(64)
      .regex(
        /^[a-z][a-z0-9._-]*$/,
        'Role name must start with a lowercase letter and use only lowercase letters, numbers, dot, underscore, or hyphen',
      ),
    description: z.string().optional(),
    builtIn: z.boolean().optional(),
    status: z.string().optional(),
    permissionIds: z.array(z.string().trim().min(1)).optional(),
  })
  .superRefine((input, ctx) => {
    const allowLegacy = allowLegacyPermissionKeys();
    for (const permissionId of input.permissionIds ?? []) {
      const key = permissionId.trim().toLowerCase();
      const parsed = parseCanonicalPermission(key);
      if (!parsed && !allowLegacy) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'Role permission IDs must be service.resource.action when legacy keys are disabled',
          path: ['permissionIds'],
        });
        continue;
      }
      if (!parsed) continue;
      if (
        !isKnownCanonicalPermission(
          parsed.service,
          parsed.resource,
          parsed.action,
        )
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unknown permission combination: ${parsed.service}.${parsed.resource}.${parsed.action}`,
          path: ['permissionIds'],
        });
      }
    }
  });

export type RoleUpsertInput = z.infer<typeof RoleUpsertSchema>;

export const PrincipalTypeSchema = z.enum(['user', 'client', 'device']);
export const ScopeSchema = z.enum(['global', 'site', 'camera', 'zone']);

export const BindingUpsertSchema = z.object({
  id: z.string().optional(),
  principalType: PrincipalTypeSchema,
  principalId: z.string().min(1),
  roleId: z.string().min(1),
  scope: ScopeSchema.default('global'),
  scopeId: z.string().optional(),
  constraints: z.record(z.unknown()).optional(),
});

export type BindingUpsertInput = z.infer<typeof BindingUpsertSchema>;

export const RevocationCreateSchema = z
  .object({
    sid: z.string().trim().min(1).optional(),
    jti: z.string().trim().min(1).optional(),
    reason: z.string().trim().optional(),
    expiresAt: z.union([z.string(), z.number()]).optional(),
  })
  .refine((input) => Boolean(input.sid || input.jti), {
    message: 'sid or jti is required',
  });

export type RevocationCreateInput = z.infer<typeof RevocationCreateSchema>;

export const SelfSessionLogoutSchema = z
  .object({
    mode: z.enum(['session', 'others', 'all']),
    sessionId: z.string().trim().min(1).optional(),
  })
  .superRefine((input, ctx) => {
    if (input.mode === 'session' && !input.sessionId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'sessionId is required when mode=session',
        path: ['sessionId'],
      });
    }
  });

export type SelfSessionLogoutInput = z.infer<typeof SelfSessionLogoutSchema>;
