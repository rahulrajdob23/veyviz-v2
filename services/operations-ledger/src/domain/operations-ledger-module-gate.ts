import { RpcException } from '@nestjs/microservices';
import type { OperationsLedgerSettings, OperationsRulePackId } from '@veyviz/shared';

type GateInput = {
  siteId?: string;
  rulePackId?: OperationsRulePackId;
};

export function isOperationsLedgerEnabledForSite(
  settings: Pick<OperationsLedgerSettings, 'enabled' | 'enabledSiteIds'> | null | undefined,
  siteId?: string,
) {
  if (!settings?.enabled) return false;
  if (!siteId) return true;
  if (settings.enabledSiteIds.length === 0) return true;
  return settings.enabledSiteIds.includes(siteId);
}

export function assertOperationsLedgerEnabled(
  settings: OperationsLedgerSettings | null | undefined,
  input: GateInput,
) {
  if (!isOperationsLedgerEnabledForSite(settings, input.siteId)) {
    throwForbidden('Operations Ledger is not enabled for this tenant or site.');
  }
  if (input.rulePackId && !settings?.rulePacks.includes(input.rulePackId)) {
    throwForbidden('Operations Ledger rule pack is not enabled for this tenant.');
  }
}

function throwForbidden(message: string): never {
  throw new RpcException({
    status: 403,
    statusCode: 403,
    message,
  });
}
