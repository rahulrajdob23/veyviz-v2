'use client';

import * as React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { CheckCircle2, ExternalLink, FileText, LogOut, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { LegalDocumentViewer } from '@/components/legal/legal-document-viewer';
import { useLegalAcceptance } from '@/components/providers/legal-acceptance-provider';
import { toast } from '@/hooks/use-toast';
import { normalizeInternalRedirectPath } from '@/lib/auth/redirect';
import {
  acceptCurrentLegalDocuments,
  getLegalDocumentShortLabel,
  getLegalDocumentUrl,
  type LegalDocumentSummary,
  type LegalDocumentType,
} from '@/lib/legal';
import { performLogout } from '@/lib/logout';

const REQUIRED_ACKS = ['terms', 'privacy', 'lawfulUse', 'aiReview'] as const;

type RequiredAck = (typeof REQUIRED_ACKS)[number];

const ACK_DOCUMENT_TYPES: Partial<Record<RequiredAck, LegalDocumentType>> = {
  terms: 'terms_and_conditions',
  privacy: 'privacy_policy',
  lawfulUse: 'ai_acceptable_use_policy',
};

export function LegalAcceptanceForm() {
  const t = useTranslations('legal.accept');
  const { data: session, status: sessionStatus } = useSession();
  const { status, loading, error, refresh } = useLegalAcceptance();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [checked, setChecked] = React.useState<Record<RequiredAck, boolean>>({
    terms: false,
    privacy: false,
    lawfulUse: false,
    aiReview: false,
  });
  const [selectedDocument, setSelectedDocument] = React.useState<LegalDocumentSummary | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const allChecked = REQUIRED_ACKS.every((key) => checked[key]);
  const nextPath = normalizeInternalRedirectPath(searchParams?.get('next') ?? null, '/');
  const legalSearch = searchParams?.toString() ?? '';

  React.useEffect(() => {
    if (sessionStatus === 'unauthenticated') {
      const callbackUrl = `${pathname}${legalSearch ? `?${legalSearch}` : ''}`;
      router.replace(
        `/login?callbackUrl=${encodeURIComponent(callbackUrl)}` as Parameters<
          typeof router.replace
        >[0],
      );
      return;
    }
    if (status?.productAccessAllowed) {
      router.replace(nextPath as Parameters<typeof router.replace>[0]);
    }
  }, [legalSearch, nextPath, pathname, router, sessionStatus, status?.productAccessAllowed]);

  const setAck = (key: RequiredAck, value: boolean) => {
    setChecked((current) => ({ ...current, [key]: value }));
  };

  const accept = async () => {
    if (!allChecked || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      const nextStatus = await acceptCurrentLegalDocuments();
      await refresh();
      if (nextStatus.productAccessAllowed) {
        router.replace(nextPath as Parameters<typeof router.replace>[0]);
        return;
      }
      toast({
        title: t('acceptIncompleteTitle'),
        description: t('acceptIncompleteDescription'),
        variant: 'destructive',
      });
    } catch (acceptError) {
      toast({
        title: t('acceptFailedTitle'),
        description:
          acceptError instanceof Error ? acceptError.message : t('acceptFailedDescription'),
        variant: 'destructive',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const signOut = async () => {
    await performLogout({
      tenant: session?.tenant ?? undefined,
      idToken: session?.idToken ?? undefined,
      skipLocalSignOutRequest: session?.authMode === 'local-e2e',
    });
  };

  if (sessionStatus === 'loading' || sessionStatus === 'unauthenticated' || loading) {
    return <LegalShell title={t('loadingTitle')} description={t('loadingDescription')} />;
  }

  if (error) {
    return (
      <LegalShell title={t('errorTitle')} description={error}>
        <Button type="button" onClick={() => void refresh()}>
          {t('retry')}
        </Button>
      </LegalShell>
    );
  }

  const documents = status?.currentRequiredDocuments ?? [];
  const reacceptance = Boolean(status?.acceptedDocuments?.length && status.missingDocuments.length);
  const documentsByType = new Map(documents.map((document) => [document.documentType, document]));

  return (
    <LegalShell
      title={reacceptance ? t('updatedTitle') : t('title')}
      description={reacceptance ? t('updatedDescription') : t('description')}
    >
      <div className="border-border/70 bg-card/70 space-y-3 rounded-lg border p-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <FileText className="text-primary h-4 w-4" />
          {t('documentsTitle')}
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {documents.map((document) => (
            <button
              key={document.documentType}
              type="button"
              onClick={() => setSelectedDocument(document)}
              className="border-border/70 bg-background/80 hover:border-primary/50 hover:bg-primary/5 focus-visible:ring-ring flex min-h-24 flex-col items-start gap-2 rounded-md border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2"
            >
              <span className="text-sm font-semibold">{document.title}</span>
              <span className="text-muted-foreground text-xs">
                {t('documentVersion', { version: document.version })}
              </span>
              <span className="text-primary mt-auto inline-flex items-center gap-1 text-xs font-semibold">
                {t('readDocumentAction')}
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="border-border/70 bg-card/70 space-y-3 rounded-lg border p-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="text-primary h-4 w-4" />
          {t('acknowledgementTitle')}
        </div>
        {REQUIRED_ACKS.map((key) => {
          const documentType = ACK_DOCUMENT_TYPES[key];
          const document = documentType ? documentsByType.get(documentType) : undefined;
          const checkboxId = `legal-ack-${key}`;

          return (
            <div key={key} className="flex items-start gap-3 text-sm leading-5">
              <input
                id={checkboxId}
                type="checkbox"
                className="mt-1 h-4 w-4"
                checked={checked[key]}
                onChange={(event) => setAck(key, event.target.checked)}
              />
              <div className="space-y-1">
                <label htmlFor={checkboxId}>{t(`acks.${key}`)}</label>
                {document && documentType ? (
                  <button
                    type="button"
                    className="text-primary inline-flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline"
                    onClick={() => setSelectedDocument(document)}
                  >
                    {t('readDocumentLink', {
                      document: getLegalDocumentShortLabel(documentType),
                    })}
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Button
          type="button"
          onClick={accept}
          disabled={!allChecked || submitting || documents.length === 0}
          className="gap-2"
        >
          <CheckCircle2 className="h-4 w-4" />
          {submitting ? t('accepting') : t('accept')}
        </Button>
        <Button type="button" variant="outline" onClick={signOut} className="gap-2">
          <LogOut className="h-4 w-4" />
          {t('signOut')}
        </Button>
      </div>

      <Dialog
        open={Boolean(selectedDocument)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedDocument(null);
          }
        }}
      >
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{selectedDocument?.title ?? t('documentDialogTitle')}</DialogTitle>
            <DialogDescription>
              {selectedDocument
                ? t('documentDialogDescription', {
                    version: selectedDocument.version,
                    date: new Date(selectedDocument.effectiveDate).toLocaleDateString(),
                  })
                : t('documentDialogTitle')}
            </DialogDescription>
          </DialogHeader>
          <LegalDocumentViewer documents={selectedDocument ? [selectedDocument] : []} />
          <DialogFooter className="gap-2">
            {selectedDocument ? (
              <Button type="button" variant="outline" asChild>
                <a
                  href={getLegalDocumentUrl(selectedDocument.documentType)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('openPublicDocument')}
                </a>
              </Button>
            ) : null}
            <Button type="button" onClick={() => setSelectedDocument(null)}>
              {t('closeDocument')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </LegalShell>
  );
}

function LegalShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  const t = useTranslations('legal.accept');

  return (
    <main className="bg-background text-foreground min-h-screen px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <header className="space-y-2">
          <div className="text-primary text-sm font-semibold uppercase tracking-wide">
            {t('eyebrow')}
          </div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
          <p className="text-muted-foreground max-w-3xl text-sm leading-6">{description}</p>
        </header>
        {children}
      </div>
    </main>
  );
}
