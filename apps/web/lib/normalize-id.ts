export const normalizeId = (value?: string | null) =>
  typeof value === 'string' ? value.trim().toLowerCase() : '';
