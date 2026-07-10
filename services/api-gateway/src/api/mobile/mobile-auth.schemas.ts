import { z } from 'zod';

const MobileDeviceSchema = z.object({
  deviceId: z.string().trim().min(1).max(128),
  platform: z.enum(['ios', 'android', 'web']).default('ios'),
  appVersion: z.string().trim().min(1).max(64),
  osVersion: z.string().trim().max(64).optional(),
});

export const MobileLoginSchema = z.object({
  code: z.string().trim().min(1),
  codeVerifier: z.string().trim().min(8),
  redirectUri: z.string().trim().url(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  device: MobileDeviceSchema,
});

export const MobileRefreshSchema = z.object({
  tenantId: z.string().trim().min(1).max(128),
  refreshToken: z.string().trim().min(1),
  sessionId: z.string().trim().min(1),
  deviceId: z.string().trim().min(1),
});

export const MobileLogoutSchema = z.object({
  tenantId: z.string().trim().min(1).max(128).optional(),
  sessionId: z.string().trim().min(1).optional(),
  deviceId: z.string().trim().min(1).optional(),
});

export const MobileLogoutAllSchema = z.object({
  tenantId: z.string().trim().min(1).max(128).optional(),
  exceptCurrent: z.boolean().optional().default(false),
});

export type MobileLoginInput = z.infer<typeof MobileLoginSchema>;
export type MobileRefreshInput = z.infer<typeof MobileRefreshSchema>;
export type MobileLogoutInput = z.infer<typeof MobileLogoutSchema>;
export type MobileLogoutAllInput = z.infer<typeof MobileLogoutAllSchema>;
