'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.deviceSchema = exports.deviceStatusSchema = void 0;
const zod_1 = require('zod');
exports.deviceStatusSchema = zod_1.z.enum(['online', 'offline', 'error']);
exports.deviceSchema = zod_1.z.object({
  id: zod_1.z.string().min(1),
  name: zod_1.z.string().min(1),
  lastSeen: zod_1.z.string().datetime(),
  status: exports.deviceStatusSchema,
  metadata: zod_1.z.record(zod_1.z.string()).optional(),
});
