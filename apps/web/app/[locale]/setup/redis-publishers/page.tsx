import { redirect } from 'next/navigation';
import type { Route } from 'next';

export default function RedisPublishersPage() {
  redirect('/settings/redis-publishers' as Route);
}
