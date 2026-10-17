import type { TFunction } from 'i18next';
export function sourceUnavailable(source: string, t: TFunction<'home'>): string {
  const keys: Record<string, string> = { 'active incidents': 'sourceActiveIncidents', sites: 'sourceSites', cameras: 'sourceCameras', alerts: 'sourceAlerts', 'camera status': 'sourceCameraStatus', 'alert totals': 'sourceAlertTotals', 'incident totals today': 'incidentsToday' };
  return t('sourceUnavailable', { source: t(keys[source] ?? 'sourceInformation') });
}
