begin;
create table if not exists device_identity_observation_grant_guards (
 tenant_id text not null, client_id text not null,
 revision bigint not null default 0 check(revision between 0 and 9007199254740991),
 pending_command_id text,
 primary key(tenant_id,client_id)
);
create table if not exists device_identity_observation_grant_cohorts (
 tenant_id text not null, client_id text not null, registry_id text not null,
 generation bigint not null default 0 check(generation between 0 and 9007199254740991),
 enabled boolean not null default true,
 primary key(tenant_id,client_id,registry_id)
);
create table if not exists device_identity_observation_grant_commands (
 tenant_id text not null, client_id text not null, command_id text not null,
 phase text not null check(phase in ('reserved','blocked','applied','cancelled')),
 blocks jsonb not null check(jsonb_typeof(blocks)='array'), confirmations jsonb not null default '[]'::jsonb check(jsonb_typeof(confirmations)='array'),
 created_at timestamptz not null default now(),
 primary key(tenant_id,client_id,command_id)
);
create index if not exists device_identity_observation_grant_pending
 on device_identity_observation_grant_guards(tenant_id,client_id) where pending_command_id is not null;
do $$ declare table_name text; begin
 foreach table_name in array array['device_identity_observation_grant_guards','device_identity_observation_grant_cohorts','device_identity_observation_grant_commands'] loop
  execute format('drop trigger if exists device_identity_cutoff_write on %I',table_name);
  execute format('create trigger device_identity_cutoff_write before insert or update on %I for each row execute function device_identity_reject_cutoff_write()',table_name);
 end loop;
end $$;
commit;
