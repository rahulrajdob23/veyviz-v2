export const normalizeId = (value?: string | null) =>
  typeof value === 'string' ? value.trim() : undefined;

export const normalizeString = (value?: string | null) =>
  typeof value === 'string' ? value.trim() : undefined;
