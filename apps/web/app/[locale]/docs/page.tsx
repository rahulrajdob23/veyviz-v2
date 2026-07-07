import Link from 'next/link';

const sections = [
  {
    title: 'AI Zero-To-Live Checklist',
    path: '/docs/ai-service-zero-to-live-checklist.md',
    summary:
      'Exact UI clicks and commands to take an AI service from zero to a live RTSP feed.',
  },
  {
    title: 'AI Hub Integration',
    path: '/docs/ai-service-hub-integration-manual.md',
    summary:
      'Consolidated RTSP, Redis, alerts, recordings, and topology integration guidance for AI services.',
  },
  {
    title: 'AI Occupancy Redis',
    path: '/docs/ai-service-occupancy-redis-contract.md',
    summary:
      'Contract for occupancy and people-count writes to the img:stream Redis stream.',
  },
  {
    title: 'AI Analytics Redis',
    path: '/docs/ai-service-redis-contract.md',
    summary:
      'Contract for perimeter and footfall writes to the analytics Redis streams.',
  },
  {
    title: 'Connector Deployment Guide',
    path: '/docs/connector-pi-deployment-user-guide.md',
    summary:
      'Primary runbook for Raspberry Pi connector onboarding, AI HD enablement, and AI stream access.',
  },
  {
    title: 'AI HD Architecture',
    path: '/docs/ai-hd-toggle-architecture.md',
    summary:
      'Canonical architecture for sd, hd_ai, hd_source, and hd_hevc plus the AI HD toggle behavior.',
  },
  {
    title: 'IAM Authorization Model',
    path: '/docs/iam-access-control-master-manual-human-style.md',
    summary:
      'Plain-language explanation of roles, bindings, scopes, and how to grant one camera or all cameras to AI.',
  },
  {
    title: 'OIDC + Keycloak',
    path: '/docs/oidc-keycloak.md',
    summary:
      'Identity provider wiring, token claims, session behavior, and login troubleshooting.',
  },
  {
    title: 'VM Deployment Guide',
    path: '/docs/deploy-vm.md',
    summary: 'How to run the local/VM stack and validate running services.',
  },
  {
    title: 'Connectivity Modes',
    path: '/docs/customer-connectivity-architecture-and-runbook.md',
    summary:
      'When to use Tailscale, VPN, and private RTSP exposure for connectors and AI services.',
  },
];

export default function DocsPage() {
  return (
    <section className="mx-auto max-w-5xl space-y-6 px-6 py-16">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">Documentation</h1>
        <p className="text-muted-foreground">
          Operational docs for local testing, IAM policy behavior, identity flows, and deployment.
        </p>
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        {sections.map((section) => (
          <article
            key={section.path}
            className="bg-card rounded-xl border p-4 transition-colors hover:border-blue-400/60"
          >
            <h2 className="text-base font-semibold">{section.title}</h2>
            <p className="text-muted-foreground mt-2 text-sm">{section.summary}</p>
            <p className="mt-3 text-xs text-blue-400">{section.path}</p>
          </article>
        ))}
      </div>

      <div className="bg-card rounded-xl border p-4 text-sm">
        <p className="font-semibold">Quick links</p>
        <div className="mt-2 flex flex-wrap gap-3">
          <Link className="text-blue-400 hover:underline" href="/settings">
            Open Settings
          </Link>
          <Link className="text-blue-400 hover:underline" href="/devices">
            Open Devices
          </Link>
          <Link className="text-blue-400 hover:underline" href="/reports">
            Open Reports
          </Link>
        </div>
      </div>
    </section>
  );
}
