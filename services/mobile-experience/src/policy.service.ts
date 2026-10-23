import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { PLATFORM_TENANT_ID, type TenancyCatalogGetRequest } from '@veyviz/contracts';
import { tenantCatalogProjectionSchema, tenantRealmSchema } from '@veyviz/shared';
import type { MobileCapability, MobilePrincipal } from './contracts';
import { MobileOwnerClients } from './internal-tcp-client';

const CAPABILITY_FLAGS: Record<MobileCapability, string> = {
  streamToken: 'MOBILE_STREAM_TOKEN_ENABLED',
  recordingExport: 'MOBILE_RECORDING_EXPORT_ENABLED',
  lnpr: 'MOBILE_LNPR_ENABLED',
  push: 'MOBILE_PUSH_ENABLED',
};

@Injectable()
export class MobileExperiencePolicy {
  constructor(private readonly clients: MobileOwnerClients) {}

  async assertAvailable(tenantId: string, principal: MobilePrincipal): Promise<void> {
    const normalizedTenantId = tenantId.trim().toLowerCase();
    if (!enabled('MOBILE_API_V1_ENABLED') || !normalizedTenantId) {
      throw unavailable();
    }
    if (!allowedTenants().has(normalizedTenantId) && !(await this.catalogPublishesRealm(normalizedTenantId))) {
      throw unavailable();
    }
    if (!enabled('MOBILE_API_V1_ENABLED')) throw unavailable();
    if (principal.tenantId.trim().toLowerCase() !== normalizedTenantId) {
      throw new RpcException({ statusCode: 403, message: 'mobile_tenant_mismatch' });
    }
    if (principal.principalIds.length === 0 || !principal.principalIds.includes(principal.sub)) {
      throw new RpcException({ statusCode: 403, message: 'mobile_principal_scope_required' });
    }
  }

  async assertCapability(
    tenantId: string,
    principal: MobilePrincipal,
    capability: MobileCapability,
  ): Promise<void> {
    await this.assertAvailable(tenantId, principal);
    if (!this.capabilityEnabled(capability)) throw unavailable();
  }

  capabilityEnabled(capability: MobileCapability): boolean {
    return enabled(CAPABILITY_FLAGS[capability]);
  }

  private async catalogPublishesRealm(tenantId: string): Promise<boolean> {
    if (!tenantRealmSchema.safeParse(tenantId).success) return false;
    try {
      const request: TenancyCatalogGetRequest = { tenantId: PLATFORM_TENANT_ID };
      const raw = await this.clients.send<unknown>('tenancy', 'tenancy.catalog.get', request);
      const catalog = tenantCatalogProjectionSchema.safeParse(raw);
      // Admission follows published realms, including stopped tenants; the existing gateway
      // lifecycle authority supplies their stable refusal before product owner commands run.
      return catalog.success && Object.prototype.hasOwnProperty.call(catalog.data.lifecycle, tenantId);
    } catch {
      // An unreadable catalog leaves only the existing static admission fallback.
      return false;
    }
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
