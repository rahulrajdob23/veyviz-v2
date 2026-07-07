import { z } from 'zod';
export declare const deviceStatusSchema: z.ZodEnum<['online', 'offline', 'error']>;
export declare const deviceSchema: z.ZodObject<
  {
    id: z.ZodString;
    name: z.ZodString;
    lastSeen: z.ZodString;
    status: z.ZodEnum<['online', 'offline', 'error']>;
    metadata: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
  },
  'strip',
  z.ZodTypeAny,
  {
    id: string;
    name: string;
    lastSeen: string;
    status: 'online' | 'offline' | 'error';
    metadata?: Record<string, string> | undefined;
  },
  {
    id: string;
    name: string;
    lastSeen: string;
    status: 'online' | 'offline' | 'error';
    metadata?: Record<string, string> | undefined;
  }
>;
export type Device = z.infer<typeof deviceSchema>;
export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
//# sourceMappingURL=device.d.ts.map
