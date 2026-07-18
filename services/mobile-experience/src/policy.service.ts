import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import type { MobileCapability, MobilePrincipal } from './contracts';

const CAPABILITY_FLAGS: Record<MobileCapability, string> = {
  streamToken: 'MOBILE_STREAM_TOKEN_ENABLED',
  recordingExport: 'MOBILE_RECORDING_EXPORT_ENABLED',
  lnpr: 'MOBILE_LNPR_ENABLED',
  push: 'MOBILE_PUSH_ENABLED',
};

@Injectable()
export class MobileExperiencePolicy {
  assertAvailable(tenantId: string, principal: MobilePrincipal): void {
    const normalizedTenantId = tenantId.trim().toLowerCase();
    if (!enabled('MOBILE_API_V1_ENABLED') || !allowedTenants().has(normalizedTenantId)) {
      throw unavailable();
    }
    if (principal.tenantId.trim().toLowerCase() !== normalizedTenantId) {
      throw new RpcException({ statusCode: 403, message: 'mobile_tenant_mismatch' });
    }
    if (principal.principalIds.length === 0 || !principal.principalIds.includes(principal.sub)) {
      throw new RpcException({ statusCode: 403, message: 'mobile_principal_scope_required' });
    }
  }

  assertCapability(
    tenantId: string,
    principal: MobilePrincipal,
    capability: MobileCapability,
  ): void {
    this.assertAvailable(tenantId, principal);
    if (!this.capabilityEnabled(capability)) throw unavailable();
  }

  capabilityEnabled(capability: MobileCapability): boolean {
    return enabled(CAPABILITY_FLAGS[capability]);
  }
}

function enabled(name: string): boolean {
  return (
    String(process.env[name] ?? '')
      .trim()
      .toLowerCase() === 'true'
  );
}

function allowedTenants(): Set<string> {
  return new Set(
    String(process.env.MOBILE_API_V1_ALLOWED_TENANTS ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  );
}

function unavailable() {
  return new RpcException({ statusCode: 404, message: 'mobile_api_unavailable' });
}
