import {
  resolveAlertDisplayLabel,
  withTestReplay,
} from '@veyviz/shared/dist/domain/operator-presentation';

// Frozen labels take precedence over today's catalogue when rendering saved report data.
export function reportAlertTypeLabel(
  entry: { type: string; label?: string; testReplay?: boolean },
  locale?: unknown,
): string {
  const label = typeof entry.label === 'string' && entry.label.trim()
    ? entry.label
    : resolveAlertDisplayLabel({ key: entry.type, locale });
  return withTestReplay(label, entry.testReplay === true);
}
