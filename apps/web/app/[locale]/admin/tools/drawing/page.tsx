'use client';

import React, { useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import type { Route } from 'next';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AccessDeniedState } from '@/components/access-denied-state';
import VideoCanvasOverlay from '@/components/drawing/VideoCanvasOverlay';
import { useRouter } from '@/i18n/navigation';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { canAccessAdminDrawingTools } from '@/lib/access-control';

export default function DrawingToolPage() {
  const t = useTranslations('drawingTool');
  const router = useRouter();
  const { data: session, status } = useSession();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canOpenDrawingTools = canAccessAdminDrawingTools(access, session?.roles);

  useEffect(() => {
    if (status === 'authenticated' && !accessLoading && !canOpenDrawingTools) {
      router.replace('/' as Route);
    }
  }, [status, accessLoading, canOpenDrawingTools, router]);

  if (status === 'loading' || accessLoading) return null;

  if (status === 'authenticated' && !canOpenDrawingTools) {
    return (
      <AccessDeniedState title={t('accessDenied.title')} message={t('accessDenied.message')} />
    );
  }
  return (
    <div className="drawing-calibration-tool flex min-h-full min-w-0 flex-col space-y-4 overflow-x-hidden p-3 sm:space-y-6 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>

      <Tabs defaultValue="drawing" className="flex flex-1 flex-col">
        <TabsList
          data-testid="drawing-tool-tabs"
          className="border-border bg-muted/70 h-11 w-full justify-start overflow-x-auto rounded-lg border px-4 py-0 dark:border-slate-800/70 dark:bg-slate-900/80"
        >
          <TabsTrigger
            data-testid="drawing-tool-tab-drawing"
            value="drawing"
            className="data-[state=active]:text-foreground h-11 min-w-0 rounded-none border-b-2 border-transparent bg-transparent px-1 text-sm shadow-none data-[state=active]:border-blue-500 data-[state=active]:bg-transparent data-[state=active]:shadow-none dark:data-[state=active]:text-white"
          >
            {t('tabs.drawing')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="drawing" className="mt-4 min-w-0 flex-1 p-3 sm:p-4">
          <VideoCanvasOverlay />
        </TabsContent>
      </Tabs>
    </div>
  );
}
