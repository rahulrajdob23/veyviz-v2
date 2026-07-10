import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import localFont from 'next/font/local';
import '../globals.css';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { AppProviders } from '@/components/providers/app-providers';
import { AppShell } from '@/components/layout/app-shell';
import { resolveTenantFromRequestState } from '@/lib/auth/tenant';
import { BRAND_ASSETS, getMetadataIcons } from '@/lib/brand-assets';
import { LOCALES, isLocale, isRtlLocale } from '@/lib/i18n';
import { resolveTenantMenuConfig } from '@/lib/menu-config.server';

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
}: LayoutProps<'/[locale]'>) {
  const { locale } = await params;
  if (!isLocale(locale)) {
    notFound();
  }

  setRequestLocale(locale);
  const cookieStore = await cookies();
  const tenant = resolveTenantFromRequestState({
    cookieTenant: cookieStore.get('vv_tenant')?.value,
  });
  const menuConfig = resolveTenantMenuConfig(
    process.env as Record<string, string | undefined>,
    tenant,
  );
  const messages = await getMessages();
  const shellChildren = children as React.ComponentProps<typeof AppShell>['children'];

  return (
    <html lang={locale} dir={isRtlLocale(locale) ? 'rtl' : 'ltr'} suppressHydrationWarning>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <AppProviders menuConfig={menuConfig}>
            <AppShell>{shellChildren}</AppShell>
          </AppProviders>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
