export const normalizeId = (value?: string | null) =>
  typeof value === 'string' ? value.trim().toLowerCase() : undefined;

export const normalizeString = (value?: string | null) =>
  typeof value === 'string' ? value.trim() : undefined;
