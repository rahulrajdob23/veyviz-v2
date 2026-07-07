import { LegalPublicDocuments } from '@/components/legal/legal-public-documents';

export const dynamic = 'force-dynamic';

type LegalDocsPageProps = {
  params: Promise<{ locale: string }>;
};

export default async function LegalDocsPage({ params }: LegalDocsPageProps) {
  const { locale } = await params;
  return <LegalPublicDocuments locale={locale} />;
}
