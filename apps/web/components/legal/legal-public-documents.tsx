'use client';

import * as React from 'react';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LegalDocumentViewer } from '@/components/legal/legal-document-viewer';
import {
  getLegalDocumentShortLabel,
  type LegalDocumentSummary,
  type LegalDocumentType,
} from '@/lib/legal';
import { brandAssetUrl, getBrandSurfaceAssets } from '@/lib/brand-assets';
import { cn } from '@/lib/utils';

type PublicLegalPayload = {
  documents?: LegalDocumentSummary[];
};

function isLegalDocumentType(value: string | null): value is LegalDocumentType {
  return (
    value === 'terms_and_conditions' ||
    value === 'privacy_policy' ||
    value === 'ai_acceptable_use_policy'
  );
}

export function LegalPublicDocuments({ locale }: { locale: string }) {
  const t = useTranslations('legal.public');
  const lightSurfaceBrand = getBrandSurfaceAssets('light');
  const darkSurfaceBrand = getBrandSurfaceAssets('dark');
  const searchParams = useSearchParams();
  const [documents, setDocuments] = React.useState<LegalDocumentSummary[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const requestedDocumentType = searchParams?.get('document') ?? null;
  const selectedDocumentType = isLegalDocumentType(requestedDocumentType)
    ? requestedDocumentType
    : undefined;

  React.useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(
          `/api/legal/public/current?locale=${encodeURIComponent(locale)}`,
          {
            cache: 'no-store',
          },
        );
        if (!response.ok) {
          throw new Error(`Request failed with status ${response.status}`);
        }
        const payload = (await response.json()) as PublicLegalPayload;
        if (active) {
          setDocuments(Array.isArray(payload.documents) ? payload.documents : []);
        }
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : t('loadFailed'));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [locale, t]);

  return (
    <main className="bg-background text-foreground min-h-screen px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <header className="border-border/70 flex flex-col gap-5 border-b pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-3">
            <Image
              src={brandAssetUrl(lightSurfaceBrand.horizontalLogo)}
              alt={t('brandAlt')}
              width={lightSurfaceBrand.horizontalLogo.width ?? 192}
              height={lightSurfaceBrand.horizontalLogo.height ?? 56}
              className="h-10 w-auto object-contain dark:hidden"
              priority
            />
            <Image
              src={brandAssetUrl(darkSurfaceBrand.horizontalLogo)}
              alt={t('brandAlt')}
              width={darkSurfaceBrand.horizontalLogo.width ?? 192}
              height={darkSurfaceBrand.horizontalLogo.height ?? 56}
              className="hidden h-10 w-auto object-contain dark:block"
              priority
            />
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('title')}</h1>
              <p className="text-muted-foreground mt-2 max-w-3xl text-sm leading-6">
                {t('description')}
              </p>
            </div>
          </div>
          <Button variant="outline" asChild>
            <a href={`/${locale}/login`}>{t('backToLogin')}</a>
          </Button>
        </header>

        {loading ? (
          <div className="border-border/70 bg-card/70 text-muted-foreground rounded-lg border p-4 text-sm">
            {t('loading')}
          </div>
        ) : null}

        {error ? (
          <div className="border-destructive/40 bg-destructive/10 text-destructive rounded-lg border p-4 text-sm">
            {error}
          </div>
        ) : null}

        {!loading && !error ? (
          <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
            <aside className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <FileText className="text-primary h-4 w-4" />
                {t('documentListTitle')}
              </div>
              <div className="grid gap-2">
                {documents.map((document) => (
                  <a
                    key={document.documentType}
                    href={`/${locale}/legal/docs?document=${encodeURIComponent(document.documentType)}`}
                    className={cn(
                      'border-border/70 hover:border-primary/50 hover:bg-primary/5 rounded-md border px-3 py-2 text-sm transition',
                      selectedDocumentType === document.documentType
                        ? 'border-primary/60 bg-primary/10 text-primary'
                        : 'text-foreground',
                    )}
                  >
                    {getLegalDocumentShortLabel(document.documentType)}
                  </a>
                ))}
              </div>
            </aside>
            <LegalDocumentViewer documents={documents} initialDocumentType={selectedDocumentType} />
          </div>
        ) : null}
      </div>
    </main>
  );
}
