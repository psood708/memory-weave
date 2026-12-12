import App from '@/components/App';
import type { Tab } from '@/components/Topbar';

// Kept here, not imported: values from a 'use client' module are not readable in a server component.
const TABS: Tab[] = ['conversation', 'files', 'evals', 'docs', 'settings'];

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  const initialTab = TABS.find(id => id === tab) ?? 'conversation';
  return <App initialTab={initialTab} />;
}
