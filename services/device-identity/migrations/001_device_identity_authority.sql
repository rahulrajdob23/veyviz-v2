begin;

create table if not exists device_identity_devices (
  tenant_id text not null,
  device_id text not null,
  document jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, device_id)
);

create table if not exists device_identity_runtime_projection_outbox (
  tenant_id text primary key,
  event_id text not null,
  action text not null,
  status text not null default 'pending',
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  last_attempt_at timestamptz,
  last_failure_at timestamptz,
  last_failure_reason text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status in ('pending', 'delivered'))
);
alter table device_identity_runtime_projection_outbox
  add column if not exists last_attempt_at timestamptz;
alter table device_identity_runtime_projection_outbox
  add column if not exists last_failure_at timestamptz;
create index if not exists device_identity_runtime_projection_outbox_ready_idx
  on device_identity_runtime_projection_outbox (status, next_attempt_at, lease_until);

create table if not exists device_identity_device_certificates (
  tenant_id text not null,
  device_id text not null,
  serial text not null,
  document jsonb not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, serial)
);
create index if not exists device_identity_device_certificates_subject_idx
  on device_identity_device_certificates (tenant_id, device_id, created_at desc);

create table if not exists device_identity_service_clients (
  tenant_id text not null,
  client_id text not null,
  document jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, client_id)
);

create table if not exists device_identity_service_client_certificates (
  tenant_id text not null,
  client_id text not null,
  serial text not null,
  document jsonb not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, serial)
);
create index if not exists device_identity_service_client_certificates_subject_idx
  on device_identity_service_client_certificates (tenant_id, client_id, created_at desc);

create table if not exists device_identity_bootstrap_tokens (
  tenant_id text not null,
  subject_kind text not null check (subject_kind in ('device', 'service_client')),
  subject_id text not null,
  token_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, subject_kind, subject_id, token_hash)
);
create index if not exists device_identity_bootstrap_tokens_expiry_idx
  on device_identity_bootstrap_tokens (expires_at);

create table if not exists device_identity_certificate_authorities (
  tenant_id text not null,
  subject_kind text not null check (subject_kind in ('device', 'service_client')),
  cert_pem text not null,
  key_pem text not null,
  issuer_common_name text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, subject_kind)
);

create table if not exists device_identity_revocations (
  tenant_id text not null,
  subject_kind text not null check (subject_kind in ('device', 'service_client')),
  subject_id text not null,
  serial text not null,
  reason text not null,
  actor_id text not null,
  revoked_at timestamptz not null default now(),
  primary key (tenant_id, subject_kind, serial)
);

create table if not exists device_identity_integration_subscriptions (
  tenant_id text not null,
  client_id text not null,
  domain text not null check (domain in ('watchlist', 'topology', 'forensics')),
  enabled boolean not null default true,
  document jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, client_id, domain)
);

-- Permanent removal fence. It carries no customer payload; the tenant slug and purge id are the
-- retained proof that credentials for a removed customer may never be recreated.
create table if not exists device_identity_tenant_cutoffs (
  tenant_id text primary key,
  purge_id text not null,
  created_at timestamptz not null default now()
);

create or replace function device_identity_reject_cutoff_write()
returns trigger language plpgsql as $$
begin
  if current_setting('veyviz.tenant_cutoff_bypass', true) = 'on' then
    return new;
  end if;
  if exists (
    select 1 from device_identity_tenant_cutoffs where tenant_id = new.tenant_id
  ) then
    raise exception 'customer removal is in progress' using errcode = '55000';
  end if;
  return new;
end;
$$;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'device_identity_devices',
    'device_identity_device_certificates',
    'device_identity_service_clients',
    'device_identity_service_client_certificates',
    'device_identity_bootstrap_tokens',
    'device_identity_certificate_authorities',
    'device_identity_revocations',
    'device_identity_integration_subscriptions'
  ] loop
    execute format('drop trigger if exists device_identity_cutoff_write on %I', table_name);
    execute format(
      'create trigger device_identity_cutoff_write before insert or update on %I for each row execute function device_identity_reject_cutoff_write()',
      table_name
    );
  end loop;
end;
$$;
create index if not exists device_identity_integration_subscriptions_active_idx
  on device_identity_integration_subscriptions (tenant_id, domain, enabled);
create unique index if not exists device_identity_single_active_forensics_processor_idx
  on device_identity_integration_subscriptions (tenant_id)
  where domain = 'forensics' and enabled = true;

commit;
