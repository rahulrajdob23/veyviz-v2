import { z } from 'zod';
import { isPemCsr } from './pem-csr';

export const DeviceEnrollSchema = z.object({
  deviceId: z.string().trim().min(1),
  status: z.string().trim().optional(),
  siteId: z.string().trim().optional(),
  cameraId: z.string().trim().optional(),
  fingerprint: z.string().trim().optional(),
  mqttIdentityEnabled: z.boolean().optional(),
  mqttUsername: z.string().trim().optional(),
  mqttCredentialVersion: z.number().int().nonnegative().optional(),
});

export type DeviceEnrollInput = z.infer<typeof DeviceEnrollSchema>;

export const DeviceCsrSchema = z.object({
  deviceId: z.string().trim().min(1),
  csr: z
    .string()
    .trim()
    .min(1)
    .refine(isPemCsr, 'csr must be a PEM certificate request'),
});

export type DeviceCsrInput = z.infer<typeof DeviceCsrSchema>;

export const DeviceBootstrapTokenIssueSchema = z.object({
  deviceId: z.string().trim().min(1),
  ttlMinutes: z.number().int().min(1).max(60).optional(),
});

export type DeviceBootstrapTokenIssueInput = z.infer<
  typeof DeviceBootstrapTokenIssueSchema
>;

export const DeviceBootstrapCertSchema = z.object({
  deviceId: z.string().trim().min(1),
  bootstrapToken: z.string().trim().min(1),
  csr: z
    .string()
    .trim()
    .min(1)
    .refine(isPemCsr, 'csr must be a PEM certificate request'),
});

export type DeviceBootstrapCertInput = z.infer<
  typeof DeviceBootstrapCertSchema
>;

const DeviceCameraBindingSchema = z.object({
  cameraId: z.string().trim().min(1),
  agentId: z.string().trim().optional(),
  siteId: z.string().trim().optional(),
});

export const DeviceMappingAgentsSchema = z.object({
  agentIds: z.array(z.string().trim().min(1)).min(1),
});

export type DeviceMappingAgentsInput = z.infer<
  typeof DeviceMappingAgentsSchema
>;

export const DeviceMappingCamerasSchema = z.object({
  cameras: z.array(DeviceCameraBindingSchema).min(1),
});

export type DeviceMappingCamerasInput = z.infer<
  typeof DeviceMappingCamerasSchema
>;

export const DeviceMappingsReplaceSchema = z.object({
  agents: z.array(z.string().trim().min(1)).default([]),
  cameras: z.array(DeviceCameraBindingSchema).default([]),
});

export type DeviceMappingsReplaceInput = z.infer<
  typeof DeviceMappingsReplaceSchema
>;

export const DeviceRtspPublishItemSchema = z.object({
  agentId: z.string().trim().min(1),
  cameraId: z.string().trim().min(1),
  variant: z.enum(['sd', 'hd_hevc', 'hd_ai', 'hd_source']),
});

export const DeviceRtspPublishTicketSchema = z.object({
  streams: z.array(DeviceRtspPublishItemSchema).min(1).max(100),
});

export type DeviceRtspPublishTicketInput = z.infer<
  typeof DeviceRtspPublishTicketSchema
>;
