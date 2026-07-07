'use client';

import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { LegalDocumentSummary, LegalDocumentType } from '@/lib/legal';

export function LegalDocumentViewer({
  documents,
  initialDocumentType,
}: {
  documents: LegalDocumentSummary[];
  initialDocumentType?: LegalDocumentType;
}) {
  const t = useTranslations('legal.accept');
  const firstDocument =
    documents.find((document) => document.documentType === initialDocumentType) ?? documents[0];
  if (!firstDocument) {
    return null;
  }

  return (
    <Tabs
      key={firstDocument.documentType}
      defaultValue={firstDocument.documentType}
      className="space-y-4"
    >
      {documents.length > 1 ? (
        <TabsList className="h-auto flex-wrap justify-start">
          {documents.map((document) => (
            <TabsTrigger key={document.documentType} value={document.documentType}>
              {document.title}
            </TabsTrigger>
          ))}
        </TabsList>
      ) : null}
      {documents.map((document) => (
        <TabsContent key={document.documentType} value={document.documentType}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{t('versionBadge', { version: document.version })}</Badge>
            <Badge variant="outline">
              {t('effectiveBadge', {
                date: new Date(document.effectiveDate).toLocaleDateString(),
              })}
            </Badge>
            <span className="text-muted-foreground break-all font-mono text-[11px]">
              {document.documentHash}
            </span>
          </div>
          <pre className="text-foreground/90 bg-muted/30 max-h-[42vh] whitespace-pre-wrap rounded-md p-4 text-sm leading-6">
            {document.content}
          </pre>
        </TabsContent>
      ))}
    </Tabs>
  );
}
