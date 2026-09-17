'use client';

import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, CreditCard, LogOut, PauseCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { Link } from '@/i18n/navigation';
import {
  getFirstAllowedTopLevelRoute,
  getFirstEnabledTopLevelRoute,
  isPayOnlyAccess,
} from '@/lib/menu-config';
import { performLogout } from '@/lib/logout';

/**
 * The screen a customer lands on once their subscription has lapsed. BILL-001 keeps their
 * sign-in alive precisely so this page is reachable, and `AppShell` routes every other screen
 * here while the grant is pay-only, so it is the only page such a customer can usefully hold.
 *
 * It is a top-level route rather than a `MenuRouteGate` child on purpose: a lapsed customer
 * has no enabled menus, so anything gated behind one is unreachable by definition.
 *
 * `/billing` is also the most guessable URL for "manage my subscription", so a paying customer
 * reaches it too. Telling them their subscription has lapsed would be a lie, and stripping the
 * chrome (it is in `AUTH_ROUTES`) would then strand them with only a sign-out button — hence the
 * branch. The distinction is the same signal the shell redirect uses, so the two cannot disagree.
 */
export default function BillingPage() {
  const t = useTranslations('billing.lapsed');
  const tActive = useTranslations('billing.active');
  const { data: session } = useSession();
  const menuConfig = useMenuConfig();
  const { access, loading } = useEffectiveAccess();

  const signOut = () =>
    performLogout({
      tenant: session?.tenant ?? undefined,
      idToken: session?.idToken ?? undefined,
      skipLocalSignOutRequest: session?.authMode === 'local-e2e',
    });

  if (loading) {
    return null;
  }

  if (!isPayOnlyAccess(access)) {
    // Everyone who is not pay-only: a paying customer who typed the URL, and the case where the
    // access summary failed to load so we cannot tell. The copy is deliberately about what this
    // screen is for rather than about their subscription, because in the second case we do not
    // know — and a way back into the product is the only thing they actually need here.
    const backRoute =
      getFirstAllowedTopLevelRoute(menuConfig, access) ?? getFirstEnabledTopLevelRoute(menuConfig);

    return (
      <main className="bg-background text-foreground min-h-screen px-4 py-8 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-3xl flex-col gap-6">
          <header className="space-y-2">
            <div className="text-primary text-sm font-semibold uppercase tracking-wide">
              {t('eyebrow')}
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{tActive('title')}</h1>
            <p className="text-muted-foreground text-sm leading-6">{tActive('description')}</p>
          </header>

          {backRoute ? (
            <div>
              <Button asChild variant="outline" className="gap-2">
                <Link href={backRoute}>
                  <ArrowLeft className="h-4 w-4" aria-hidden />
                  {tActive('back')}
                </Link>
              </Button>
            </div>
          ) : null}
        </div>
      </main>
    );
  }

  return (
    <main className="bg-background text-foreground min-h-screen px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <header className="space-y-2">
          <div className="text-primary text-sm font-semibold uppercase tracking-wide">
            {t('eyebrow')}
          </div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl">
            <PauseCircle className="h-6 w-6 flex-shrink-0 text-amber-500" aria-hidden />
            {t('title')}
          </h1>
          <p className="text-muted-foreground text-sm leading-6">{t('description')}</p>
        </header>

        <section className="border-border/70 bg-card/70 space-y-3 rounded-lg p-4">
          <h2 className="text-sm font-semibold">{t('accessTitle')}</h2>
          <ul className="text-muted-foreground list-inside list-disc space-y-2 text-sm leading-6">
            <li>{t('accessSignIn')}</li>
            <li>{t('accessScreens')}</li>
            <li>{t('accessNotices')}</li>
          </ul>
        </section>

        <section className="border-border/70 bg-card/70 space-y-3 rounded-lg p-4">
          <h2 className="text-sm font-semibold">{t('restoreTitle')}</h2>
          <p className="text-muted-foreground text-sm leading-6">{t('restoreBody')}</p>
          <p className="text-muted-foreground text-sm leading-6">{t('restoreActivation')}</p>
        </section>

        {/*
         * ponytail: this is the checkout seam, and it is deliberately copy rather than a control.
         * Missing before an action can honestly live here: (1) a payment provider — DECISIONS.md
         * D3 picks Razorpay and PhonePe and neither is built; (2) a web-api route that opens a
         * checkout session; (3) an entitlement signal telling this page which plan and amount is
         * owed — `apps/web` has no billing provider at all, only the legal-acceptance analogue.
         * A button that renders and does nothing costs the customer a support call, so there
         * isn't one. Attach the action inside this section when those three exist.
         */}
        <section className="border-border/70 bg-card/70 space-y-2 rounded-lg border border-dashed p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <CreditCard className="h-4 w-4 flex-shrink-0" aria-hidden />
            {t('onlinePaymentTitle')}
          </h2>
          <p className="text-muted-foreground text-sm leading-6">{t('onlinePaymentBody')}</p>
        </section>

        <div>
          <Button type="button" variant="outline" onClick={() => void signOut()} className="gap-2">
            <LogOut className="h-4 w-4" aria-hidden />
            {t('signOut')}
          </Button>
        </div>
      </div>
    </main>
  );
}
