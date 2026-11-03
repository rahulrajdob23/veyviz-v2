begin;

create table if not exists device_identity_measurement_plan_control (
 tenant_id text primary key,
 document jsonb not null,
 updated_at timestamptz not null default now(),
 check (jsonb_typeof(document)='object'),
 check ((document#>>'{desired,tenantId}'=tenant_id) is true),
 check (((document#>>'{desired,planGeneration}')::bigint between 1 and 9007199254740991) is true)
);
create table if not exists device_identity_measurement_plan_commands (
 tenant_id text not null,
 authority_event_id text not null,
 payload_hash text not null check (payload_hash ~ '^[a-f0-9]{64}$'),
 document jsonb not null,
 created_at timestamptz not null default now(),
 primary key (tenant_id,authority_event_id),
 check (jsonb_typeof(document)='object'),
 check ((document#>>'{install,fence,tenantId}'=tenant_id) is true),
 check ((document#>>'{install,authorityEventId}'=authority_event_id) is true),
 check ((document#>>'{install,payloadHash}'=payload_hash) is true)
);
create index if not exists device_identity_measurement_plan_pending
 on device_identity_measurement_plan_control(tenant_id) where document->>'pending'='true';

create or replace function device_identity_reject_measurement_plan_receipt_update()
returns trigger language plpgsql as $$
begin
 raise exception 'Measurement plan command receipts are immutable' using errcode='55000';
end;
$$;
drop trigger if exists device_identity_measurement_plan_commands_immutable on device_identity_measurement_plan_commands;
create trigger device_identity_measurement_plan_commands_immutable before update on device_identity_measurement_plan_commands
 for each row execute function device_identity_reject_measurement_plan_receipt_update();

do $$
declare table_name text;
begin
 foreach table_name in array array['device_identity_measurement_plan_control','device_identity_measurement_plan_commands'] loop
  execute format('drop trigger if exists device_identity_cutoff_write on %I',table_name);
  execute format('create trigger device_identity_cutoff_write before insert or update on %I for each row execute function device_identity_reject_cutoff_write()',table_name);
 end loop;
end;
$$;
commit;
