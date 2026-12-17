import { z } from 'zod';
import { NOTIFICATION_TYPES, SEVERITIES } from '../constants/enums';
import { isoDateSchema, objectIdSchema } from './common';

export const notificationSchema = z.object({
  id: objectIdSchema,
  type: z.enum(NOTIFICATION_TYPES),
  title: z.string(),
  body: z.string(),
  severity: z.enum(SEVERITIES).nullable(),
  incidentId: objectIdSchema.nullable(),
  read: z.boolean(),
  createdAt: isoDateSchema,
});
export type Notification = z.infer<typeof notificationSchema>;
