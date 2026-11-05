import {z} from 'zod';

export const ServiceClientPublicCsrSchema=z.object({
  clientId:z.string().trim().min(1).max(180).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
  bootstrapToken:z.string().trim().min(1).max(512),
  csr:z.string().trim().max(65536).regex(/^-----BEGIN CERTIFICATE REQUEST-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END CERTIFICATE REQUEST-----$/),
}).strict();

// Only these public fields may leave the enrollment exchange or enter its download.
const publicPem=z.string().trim().max(65536).regex(/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END CERTIFICATE-----$/);
export const PublicServiceClientCertificateSchema=z.object({
  version:z.literal(1),tenantId:z.string().min(1),clientId:z.string().min(1),
  csrSha256:z.string().regex(/^[a-f0-9]{64}$/),
  certificatePem:publicPem,
  certificateChainPem:z.array(publicPem).min(1).max(8),
  fingerprint:z.string().regex(/^[a-f0-9]{64}$/),validFrom:z.string().datetime(),validTo:z.string().datetime(),
}).strict();
export type PublicServiceClientCertificate=z.infer<typeof PublicServiceClientCertificateSchema>;
