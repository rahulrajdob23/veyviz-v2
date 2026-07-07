import { z } from 'zod';
export declare const alertLevelSchema: z.ZodEnum<['info', 'warning', 'critical']>;
export declare const alertEventSchema: z.ZodObject<
  {
    id: z.ZodString;
    deviceId: z.ZodString;
    level: z.ZodEnum<['info', 'warning', 'critical']>;
    message: z.ZodString;
    createdAt: z.ZodString;
  },
  'strip',
  z.ZodTypeAny,
  {
    id: string;
    message: string;
    deviceId: string;
    level: 'info' | 'warning' | 'critical';
    createdAt: string;
  },
  {
    id: string;
    message: string;
    deviceId: string;
    level: 'info' | 'warning' | 'critical';
    createdAt: string;
  }
>;
export declare const createAlertInputSchema: z.ZodObject<
  Omit<
    {
      id: z.ZodString;
      deviceId: z.ZodString;
      level: z.ZodEnum<['info', 'warning', 'critical']>;
      message: z.ZodString;
      createdAt: z.ZodString;
    },
    'id' | 'createdAt'
  > & {
    id: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodOptional<z.ZodString>;
  },
  'strip',
  z.ZodTypeAny,
  {
    message: string;
    deviceId: string;
    level: 'info' | 'warning' | 'critical';
    id?: string | undefined;
    createdAt?: string | undefined;
  },
  {
    message: string;
    deviceId: string;
    level: 'info' | 'warning' | 'critical';
    id?: string | undefined;
    createdAt?: string | undefined;
  }
>;
export type AlertEvent = z.infer<typeof alertEventSchema>;
export type AlertLevel = z.infer<typeof alertLevelSchema>;
export type CreateAlertInput = z.infer<typeof createAlertInputSchema>;
//# sourceMappingURL=alert.d.ts.map
