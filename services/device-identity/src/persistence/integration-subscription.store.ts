import { Injectable } from '@nestjs/common';
import type { QueryResultRow } from 'pg';
import { DeviceIdentityPostgresService } from './device-identity-postgres.service';
import type { JsonRecord } from './device-identity.store';

type SubscriptionRow = QueryResultRow & { document: JsonRecord };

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

  async upsert(
    tenantId: string,
    clientId: string,
    domain: string,
    enabled: boolean,
    document: JsonRecord,
  ) {
    const result = await this.db.query<SubscriptionRow>(
      `insert into device_identity_integration_subscriptions
       (tenant_id, client_id, domain, enabled, document)
       values ($1, $2, $3, $4, $5::jsonb)
       on conflict (tenant_id, client_id, domain) do update
       set enabled = excluded.enabled, document = excluded.document, updated_at = now()
       returning document`,
      [tenantId, clientId, domain, enabled, JSON.stringify(document)],
    );
    return result.rows[0]?.document ?? document;
  }
}
