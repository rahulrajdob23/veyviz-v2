'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.createAlertInputSchema = exports.alertEventSchema = exports.alertLevelSchema = void 0;
const zod_1 = require('zod');
exports.alertLevelSchema = zod_1.z.enum(['info', 'warning', 'critical']);
exports.alertEventSchema = zod_1.z.object({
  id: zod_1.z.string().uuid(),
  deviceId: zod_1.z.string().min(1),
  level: exports.alertLevelSchema,
  message: zod_1.z.string().min(1),
  createdAt: zod_1.z.string().datetime(),
});
exports.createAlertInputSchema = exports.alertEventSchema
  .omit({
    id: true,
    createdAt: true,
  })
  .extend({
    id: zod_1.z.string().uuid().optional(),
    createdAt: zod_1.z.string().datetime().optional(),
  });
