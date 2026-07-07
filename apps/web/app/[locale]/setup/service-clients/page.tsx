import { redirect } from 'next/navigation';
import type { Route } from 'next';

export default function ServiceClientsPage() {
  redirect('/settings/service-clients' as Route);
}
