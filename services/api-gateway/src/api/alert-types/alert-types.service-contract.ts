import type {
  AlertTypeCreateInput,
  AlertTypeLoadDefaultsInput,
  AlertTypeUpdateInput,
} from '../../dto/alert-types.dto';
import type { InternalRpcTraceContext } from '@veyviz/internal-rpc';

export type AlertTypesGatewayOptions = {
  trace?: InternalRpcTraceContext;
};

export abstract class AlertTypesGatewayContract {
  abstract list(
    tenantId: string,
    options?: AlertTypesGatewayOptions,
  ): Promise<unknown>;

  abstract create(
    input: AlertTypeCreateInput,
    tenantId: string,
    options?: AlertTypesGatewayOptions,
  ): Promise<unknown>;

  abstract loadDefaults(
    input: AlertTypeLoadDefaultsInput,
    tenantId: string,
    options?: AlertTypesGatewayOptions,
  ): Promise<unknown>;

  abstract update(
    id: string,
    patch: AlertTypeUpdateInput,
    tenantId: string,
    options?: AlertTypesGatewayOptions,
  ): Promise<unknown>;

  abstract delete(
    id: string,
    tenantId: string,
    options?: AlertTypesGatewayOptions,
  ): Promise<unknown>;
}
