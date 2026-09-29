import {
  DELIVERY_PROVIDERS,
  type DeliveryProvider,
  type DeliveryProviderAdapter,
} from '@veyviz/shared/dist/domain/delivery-outbox';

export const ALERT_DELIVERY_PROVIDERS = [
  ...DELIVERY_PROVIDERS,
  'meta',
] as const;

export type AlertDeliveryProvider = DeliveryProvider | 'meta';

export type AlertDeliveryProviderAdapter<
  TPayload extends Record<string, unknown> = Record<string, unknown>,
> = Omit<DeliveryProviderAdapter<TPayload>, 'provider'> & {
  provider: AlertDeliveryProvider;
};
