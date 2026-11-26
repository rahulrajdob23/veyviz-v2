import type { Metadata, Viewport } from 'next';
import { cookies, headers } from 'next/headers';
import { NextRequest } from 'next/server';
import { notFound } from 'next/navigation';
import localFont from 'next/font/local';
import '../globals.css';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { AppProviders } from '@/components/providers/app-providers';
import { AppShell } from '@/components/layout/app-shell';
import { resolveTenantFromRequestState } from '@/lib/auth/tenant';
import { readNextAuthToken } from '@/lib/auth/nextauth-token';
import { BRAND_ASSETS, getMetadataIcons } from '@/lib/brand-assets';
import { LOCALES, isLocale, isRtlLocale } from '@/lib/i18n';
import { resolveTenantMenuConfig } from '@/lib/menu-config.server';
import { PWA_INSTALL_PROMPT_SCRIPT } from '@/lib/pwa/install-prompt';
import type { EnabledTicketingNavigation } from '@/lib/ticketing-navigation';

const geistSans = localFont({
  src: '../fonts/GeistVF.woff',
  variable: '--font-geist-sans',
  weight: '100 900',
});
const geistMono = localFont({
  src: '../fonts/GeistMonoVF.woff',
  variable: '--font-geist-mono',
  weight: '100 900',
});

export const metadata: Metadata = {
  title: BRAND_ASSETS.name,
  description: BRAND_ASSETS.description,
  applicationName: BRAND_ASSETS.applicationName,
  manifest: '/manifest.webmanifest',
  formatDetection: {
    telephone: false,
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: BRAND_ASSETS.applicationName,
  },
  icons: getMetadataIcons(),
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: BRAND_ASSETS.colors.theme,
};

export const dynamic = 'force-dynamic';

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}>) {
  const { locale } = await params;
  if (!isLocale(locale)) {
    notFound();
  }

  setRequestLocale(locale);
  const cookieStore = await cookies();
  const token = await readNextAuthToken(
    new NextRequest('https://veyviz.internal/', { headers: await headers() }),
  );
  const tenant = resolveTenantFromRequestState({
    cookieTenant:
      (typeof token?.tenant === 'string' && token.tenant.trim()) ||
      cookieStore.get('vv_tenant')?.value,
  });
  const menuConfig = resolveTenantMenuConfig(
    process.env as Record<string, string | undefined>,
    tenant,
  );
  const messages = await getMessages();
  const signedInTenant = typeof token?.tenant === 'string' ? token.tenant.trim() : '';
  const ticketingNavigation: EnabledTicketingNavigation | undefined = signedInTenant
    ? {
        tenant: signedInTenant,
        screens: ([
          ['command-tower', process.env.VEYVIZ_COMMAND_TOWER_WEB_ENABLED === 'true' ? signedInTenant : undefined],
          ['routing-matrix', process.env.VEYVIZ_TICKETING_ROUTING_MATRIX_WEB_TENANT],
          ['staff-groups', process.env.VEYVIZ_STAFF_GROUPS_WEB_TENANT],
        ] as const).filter(([, realm]) => realm?.trim() === signedInTenant).map(([screen]) => screen),
      }
    : undefined;

  return (
    <html lang={locale} dir={isRtlLocale(locale) ? 'rtl' : 'ltr'} suppressHydrationWarning>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <script id="veyviz-pwa-install" dangerouslySetInnerHTML={{ __html: PWA_INSTALL_PROMPT_SCRIPT }} />
        <NextIntlClientProvider locale={locale} messages={messages}>
          <AppProviders menuConfig={menuConfig}>
            <AppShell ticketingNavigation={ticketingNavigation}>{children}</AppShell>
          </AppProviders>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
