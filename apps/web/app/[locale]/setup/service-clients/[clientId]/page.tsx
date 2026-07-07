import { redirect } from 'next/navigation';
import type { Route } from 'next';

export default async function ServiceClientDetailPage({
  params,
}: {
  params: Promise<{ clientId: string }>;
}) {
  const { clientId } = await params;
  redirect(`/settings/service-clients/${clientId}` as Route);
}
