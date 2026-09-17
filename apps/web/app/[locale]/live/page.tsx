import { Metadata } from 'next';
import { Suspense } from 'react';
import { getTranslations } from 'next-intl/server';
import { LiveGrid } from '@/components/live/live-grid';
import AlertsStreamConnector from '@/components/alerts-stream-connector';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'live.page' });
  return { title: t('metaTitle') };
}

export default async function LivePage() {
  const t = await getTranslations('live.page');

  return (
    <MenuRouteGate menuId="live">
      <div className="flex h-full flex-col">
        <AlertsStreamConnector />
        <header className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
            <p className="text-muted-foreground text-sm">{t('description')}</p>
          </div>
        </header>
        <div className="flex flex-1 flex-col">
          <Suspense
            fallback={
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 6 }).map((_, index) => (
                  <div
                    key={index}
                    className="border-border/50 bg-muted/30 h-[260px] animate-pulse rounded-xl border"
                  />
                ))}
              </div>
            }
          >
            <LiveGrid />
          </Suspense>
        </div>
      </div>
    </MenuRouteGate>
  );
}
