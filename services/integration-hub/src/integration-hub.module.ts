import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { readFileSync } from 'node:fs';
import { SandboxPaymentProvider } from './adapters/sandbox-payment-provider';
import { BillingCommandController } from './billing-command.controller';
import { BillingService } from './billing.service';
import { MongoModule } from './config/mongo.module';
import { BillingClock } from './domain/billing-clock';
import { resolvePaymentProviderMode } from './domain/payment-mode';
import type { BillingPaymentProviderMode } from '@veyviz/contracts/dist/billing-commands';
import { IntegrationHubHealthController } from './health/integration-hub-health.controller';
import { MongoBillingStore } from './mongo-billing.store';
import {
  ProviderEventInboxEntity,
  ProviderEventInboxSchema,
} from './models/provider-event-inbox.model';
import {
  SubscriptionPeriodEntity,
  SubscriptionPeriodSchema,
} from './models/subscription-period.model';
import { SubscriptionEntity, SubscriptionSchema } from './models/subscription.model';

/**
 * Selects the payment adapter ONCE, here. `resolvePaymentProviderMode` throws outside a sandbox
 * environment when sandbox is configured, so the process crash-loops rather than settling free
 * payments. Nothing below this factory can tell which adapter it got — there is no environment
 * test anywhere in the activation path.
 */
export function createPaymentProvider(env: Record<string, string | undefined> = process.env) {
  const mode = resolvePaymentProviderMode(env);
  if (mode === 'sandbox') {
    const secretFile = env.BILLING_SANDBOX_WEBHOOK_SECRET_FILE?.trim();
    const secret = secretFile
      ? readFileSync(secretFile, 'utf8').trim()
      : (env.BILLING_SANDBOX_WEBHOOK_SECRET?.trim() ?? '');
    return new SandboxPaymentProvider(secret);
  }
  // NOT IMPLEMENTED, AND IT THROWS RATHER THAN FALLING BACK. The Razorpay and PhonePe adapters are
  // a separate work item (pack 13 WI-7 and WI-8). A stub that accepted events would be an adapter
  // that settles unsigned money, which is worse than a cell that will not start.
  throw new Error(
    `Payment provider '${mode}' has no adapter yet (pack 13 WI-7/WI-8). ` +
      'Only PAYMENT_PROVIDER_MODE=sandbox is implemented, and only in a sandbox environment.',
  );
}

/**
 * WI-1 was the scaffold: the Mongo authority and the health surface, and nothing else. Pack 13's
 * billing domain now lands here rather than in a second service — the subscription aggregate, the
 * status machine, the billing test clock, the sandbox adapter and the reconciliation sweep.
 *
 * WHY HERE AND NOT IN A `services/billing`: this module already owned the deploy home a second
 * service would have had to be given — five kustomize files, the network policy, the Mongo
 * authority with its cross-database boot refusal, the health id and the image slot — and its own
 * package description already named payment adapters, webhook intake and the money ledger. Two
 * doors into the same money is worse than either choice.
 *
 * The three collections live in `veyviz_integration_hub`, which is the database this service
 * already refuses at boot to deviate from.
 */
@Module({
  imports: [
    MongoModule,
    MongooseModule.forFeature([
      { name: SubscriptionEntity.name, schema: SubscriptionSchema },
      { name: SubscriptionPeriodEntity.name, schema: SubscriptionPeriodSchema },
      { name: ProviderEventInboxEntity.name, schema: ProviderEventInboxSchema },
    ]),
  ],
  controllers: [IntegrationHubHealthController, BillingCommandController],
  providers: [
    MongoBillingStore,
    { provide: BillingClock, useFactory: () => new BillingClock() },
    { provide: 'BILLING_PAYMENT_PROVIDER', useFactory: () => createPaymentProvider() },
    // The provider IDENTITY, resolved from configuration exactly once and handed to the service, so
    // the inbox key cannot be set by a caller. `resolvePaymentProviderMode` has already thrown at
    // boot if this is sandbox outside a sandbox environment.
    {
      provide: 'BILLING_PAYMENT_PROVIDER_ID',
      useFactory: (): BillingPaymentProviderMode => resolvePaymentProviderMode(),
    },
    {
      provide: BillingService,
      inject: [
        MongoBillingStore,
        'BILLING_PAYMENT_PROVIDER',
        BillingClock,
        'BILLING_PAYMENT_PROVIDER_ID',
      ],
      useFactory: (
        store: MongoBillingStore,
        provider: SandboxPaymentProvider,
        clock: BillingClock,
        providerId: BillingPaymentProviderMode,
      ) => new BillingService(store, provider, clock, providerId),
    },
  ],
})
export class IntegrationHubModule {}
