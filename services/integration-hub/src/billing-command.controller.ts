import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import type {
  BillingClockAdvanceRequest,
  BillingSubscriptionCreateRequest,
  BillingSubscriptionCreateResponse,
  BillingClockAdvanceResponse,
  BillingProviderEventApplyRequest,
  BillingProviderEventApplyResponse,
  BillingReconciliationSweepRequest,
  BillingReconciliationSweepResponse,
  BillingSubscriptionGetRequest,
  BillingSubscriptionGetResponse,
} from '@veyviz/contracts/dist/billing-commands';
import { BillingService } from './billing.service';
import { BillingClock } from './domain/billing-clock';
import { requireInternalServiceToken, type InternalMessage } from './internal-auth';

@Controller()
export class BillingCommandController {
  constructor(
    private readonly billing: BillingService,
    private readonly clock: BillingClock,
  ) {}

  @MessagePattern({ cmd: 'billing.subscription.create' })
  async subscriptionCreate(
    @Payload() payload: InternalMessage & BillingSubscriptionCreateRequest,
  ): Promise<BillingSubscriptionCreateResponse> {
    requireInternalServiceToken(payload);
    return this.billing.createSubscription(payload);
  }

  @MessagePattern({ cmd: 'billing.subscription.get' })
  async subscriptionGet(
    @Payload() payload: InternalMessage & BillingSubscriptionGetRequest,
  ): Promise<BillingSubscriptionGetResponse> {
    requireInternalServiceToken(payload);
    try {
      const record = await this.billing.readSubscription(payload.tenantId, payload.subscriptionId);
      return record ? { status: 'resolved', subscription: record } : { status: 'notFound' };
    } catch (error) {
      // PACK 13 § 6, AND IT IS THE WHOLE REASON THIS CATCH EXISTS. A failed read is `unresolved`,
      // never `notFound`. Answering "no subscription" because the store was unreachable is the
      // RCA class-2 defect that degrades a paying customer on our own outage — and on a billing
      // surface it produces a support ticket and a refund.
      return {
        status: 'unresolved',
        reason: error instanceof Error ? error.message : 'billing store unavailable',
      };
    }
  }

  @MessagePattern({ cmd: 'billing.provider-event.apply' })
  async providerEventApply(
    @Payload() payload: InternalMessage & BillingProviderEventApplyRequest,
  ): Promise<BillingProviderEventApplyResponse> {
    requireInternalServiceToken(payload);
    return this.billing.applyProviderEvent({
      tenantId: payload.tenantId,
      provider: payload.provider,
      // Base64 because the signature covers the exact bytes the provider sent. A JSON round-trip
      // through the RPC envelope would re-serialise them and every signature would fail.
      rawBody: Buffer.from(payload.rawBodyBase64, 'base64'),
      headers: payload.headers ?? {},
    });
  }

  @MessagePattern({ cmd: 'billing.reconciliation.sweep' })
  async reconciliationSweep(
    @Payload() payload: InternalMessage & BillingReconciliationSweepRequest,
  ): Promise<BillingReconciliationSweepResponse> {
    requireInternalServiceToken(payload);
    return this.billing.sweep({ tenantId: payload.tenantId, limit: payload.limit });
  }

  @MessagePattern({ cmd: 'billing.clock.advance' })
  async clockAdvance(
    @Payload() payload: InternalMessage & BillingClockAdvanceRequest,
  ): Promise<BillingClockAdvanceResponse> {
    requireInternalServiceToken(payload);
    // The command EXISTS in every environment and REFUSES outside a sandbox one, rather than the
    // handler being absent in some builds. An absent handler answers "unknown command", which is
    // indistinguishable from a routing fault; a refusal names the environment and the reason.
    return this.clock.advance(payload.hours);
  }
}
