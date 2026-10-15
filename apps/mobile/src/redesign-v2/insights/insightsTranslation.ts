import { t } from '../i18n/translate';

export type InsightsTranslator = (key: string, options?: Record<string, unknown>) => string;

export const insightsT: InsightsTranslator = (key, options) => t(key, options, 'insights');

export function visitDirection(value: string | null, tx: InsightsTranslator): string {
  const key = value?.trim().toLowerCase();
  if (key === 'entry' || key === 'in' || key === 'inbound') return tx('direction.entry');
  if (key === 'exit' || key === 'out' || key === 'outbound') return tx('direction.exit');
  return tx('plates.directionUnknown');
}

export function visitEvidenceMessage(state: string, tx: InsightsTranslator): string {
  if (state === 'available') return tx('evidence.availableMessage');
  if (state === 'restricted') return tx('evidence.restrictedMessage');
  if (state === 'processing') return tx('evidence.processingMessage');
  return tx('evidence.none');
}
