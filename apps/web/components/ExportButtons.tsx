'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { exportAlertsCsv, exportAlertsJson, type AlertExportRow } from '@/lib/alerts-export';

export default function ExportButtons({ rows }: { rows: AlertExportRow[] }) {
  const t = useTranslations('alertsExport');
  return (
    <div className="flex gap-2">
      <button
        className="border-border bg-secondary text-foreground hover:bg-accent rounded-md border px-3 py-1 text-sm transition"
        onClick={() => exportAlertsCsv(rows)}
        type="button"
      >
        {t('csv')}
      </button>
      <button
        className="border-border bg-secondary text-foreground hover:bg-accent rounded-md border px-3 py-1 text-sm transition"
        onClick={() => exportAlertsJson(rows)}
        type="button"
      >
        {t('json')}
      </button>
    </div>
  );
}
