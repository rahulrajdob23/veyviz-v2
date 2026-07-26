import { z } from 'zod';

/**
 * One IANA timezone validator for the whole workspace. The platform's own tz
 * database is the authority — a name it cannot resolve is not a timezone, no
 * matter how well-formed it looks.
 */
export const IanaTimezoneSchema = z
  .string()
  .min(1)
  .refine((timezone) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone });
      return true;
    } catch {
      return false;
    }
  }, 'Invalid IANA timezone');
