import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { QueryResultRow } from 'pg';
import { DeviceIdentityPostgresService } from './device-identity-postgres.service';
import type { JsonRecord } from './device-identity.store';
import { topologySyncTransport } from '../domain/topology-sync-binding';
import { AiClientDeliveryFamilySchema, AiClientDeliverySettingsSchema } from '@veyviz/contracts';

type SubscriptionRow = QueryResultRow & { document: JsonRecord };
type TenantSubscriptionRow = SubscriptionRow & { tenant_id: string };

@Injectable()
export class IntegrationSubscriptionStore {
  constructor(private readonly db: DeviceIdentityPostgresService) {}

  async get(tenantId: string, clientId: string, domain: string) {
    const result = await this.db.query<SubscriptionRow>(
      `select document from device_identity_integration_subscriptions
       where tenant_id = $1 and client_id = $2 and domain = $3`,
      [tenantId, clientId, domain],
    );
    return result.rows[0]?.document ?? null;
  }

  async getActiveForOtherClient(tenantId: string, clientId: string, domain: string) {
    const result = await this.db.query<SubscriptionRow>(
      `select document from device_identity_integration_subscriptions
       where tenant_id = $1 and domain = $2 and enabled = true and client_id <> $3
       limit 1`,
      [tenantId, domain, clientId],
    );
    return result.rows[0]?.document ?? null;
  }

  async getActive(tenantId: string, domain: string) {
    const result = await this.db.query<SubscriptionRow>(
      `select document from device_identity_integration_subscriptions
       where tenant_id = $1 and domain = $2 and enabled = true
       order by updated_at desc limit 1`,
      [tenantId, domain],
    );
    return result.rows[0]?.document ?? null;
  }

  /** Cross-tenant read for the integration dispatcher. Callers must pin `domains` themselves. */
  async listEnabled(domains: string[]) {
    const result = await this.db.query<TenantSubscriptionRow>(
      `select tenant_id, document from device_identity_integration_subscriptions
       where enabled = true and domain = any($1)
       and (domain <> 'topology' or exists (
         select 1 from device_identity_service_clients c
         where c.tenant_id = device_identity_integration_subscriptions.tenant_id
           and c.client_id = device_identity_integration_subscriptions.client_id
           and c.document->>'adminStatus' = 'active'
           and c.document->'requestedPurposes' @> '["topology_sync"]'::jsonb
           and coalesce(c.document->'aiDelivery'->>'mode', c.document->>'topologySyncTransport',
             case when c.document->'topologySyncBinding'->>'connectorDeviceId' is not null
               then 'mqtt' else 'webhook' end) = 'webhook'))
       order by tenant_id, client_id, domain`,
      [domains],
    );
    return result.rows.map((row) => ({ tenantId: row.tenant_id, document: row.document }));
  }

  /**
   * Merges delivery-state fields into an existing subscription document. `enabled` and every
   * config field survive untouched — the dispatcher reports state, it never edits config.
   */
  async updateDeliveryState(tenantId: string, clientId: string, domain: string, patch: JsonRecord) {
    const result = await this.db.query<SubscriptionRow>(
      `update device_identity_integration_subscriptions set document = document || $4::jsonb
       where tenant_id = $1 and client_id = $2 and domain = $3 returning document`,
      [tenantId, clientId, domain, JSON.stringify(patch)]);
    return result.rows[0]?.document ?? null;
  }

  async upsert(
    tenantId: string,
    clientId: string,
    domain: string,
    enabled: boolean,
    document: JsonRecord,
  ) {
    const save = async (query: typeof this.db.query) => {
    const result = await query<SubscriptionRow>(
      `insert into device_identity_integration_subscriptions
       (tenant_id, client_id, domain, enabled, document)
       values ($1, $2, $3, $4, $5::jsonb)
       on conflict (tenant_id, client_id, domain) do update
       set enabled = excluded.enabled, document = excluded.document, updated_at = now()
       returning document`,
      [tenantId, clientId, domain, enabled, JSON.stringify(document)],
    );
    return result.rows[0]?.document ?? document;
    };
    return this.db.transaction(async (client) => {
      const current = await client.query<SubscriptionRow>(
        'select document from device_identity_service_clients where tenant_id = $1 and client_id = $2 for update',
        [tenantId, clientId]);
      const row = current.rows[0]?.document;
      if (!row && domain === 'topology') throw new NotFoundException('service client not found');
      const lease = row?.[`${domain}WebhookDeliveryLease`] as JsonRecord | undefined;
      if (lease && Date.parse(String(lease.expiresAt)) > Date.now())
        throw new ConflictException('Webhook delivery is in progress; retry after it finishes');
      const mode = AiClientDeliverySettingsSchema.safeParse(row?.aiDelivery);
      const family = AiClientDeliveryFamilySchema.safeParse(domain);
      if (enabled && mode.success && family.success && (mode.data.mode !== 'webhook' || !mode.data.enabled[family.data]))
        throw new BadRequestException('Enable Webhook/HTTPS for this family in AI delivery settings');
      if (enabled && domain === 'topology' && row && topologySyncTransport(row) !== 'webhook')
        throw new BadRequestException('select Webhook/HTTPS transport before enabling webhook delivery');
      return save(client.query.bind(client) as typeof this.db.query);
    });
  }
}
