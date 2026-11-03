begin;

-- Membership/tombstones have no TTL. An old binding can never become an initial grant again.
create table if not exists device_identity_measurement_work (
 tenant_id text not null, registry_id text not null, assignment_id text not null,
 document jsonb not null, updated_at timestamptz not null default now(),
 primary key (tenant_id,registry_id,assignment_id),
 check (jsonb_typeof(document)='object'),
 check (document#>>'{desired,tenantId}'=tenant_id),
 check (document#>>'{desired,registryId}'=registry_id),
 check (document#>>'{desired,assignmentId}'=assignment_id),
 check (jsonb_array_length(document#>'{desired,measurementBindingIds}') between 1 and 128),
 check ((document#>>'{desired,workGeneration}')::bigint between 1 and 9007199254740991)
);
create table if not exists device_identity_measurement_work_members (
 tenant_id text not null,registry_id text not null,measurement_binding_id text not null,assignment_id text not null,
 primary key (tenant_id,registry_id,measurement_binding_id),
 foreign key (tenant_id,registry_id,assignment_id) references device_identity_measurement_work(tenant_id,registry_id,assignment_id)
);
create table if not exists device_identity_measurement_work_commands (
 tenant_id text not null,command_id text not null,document jsonb not null,created_at timestamptz not null default now(),
 primary key (tenant_id,command_id),
 check (jsonb_typeof(document)='object'),
 check (document#>>'{request,tenantId}'=tenant_id),
 check (document#>>'{request,commandId}'=command_id)
);
create index if not exists device_identity_measurement_work_pending on device_identity_measurement_work(tenant_id,registry_id,assignment_id)
 where document->>'pending'='true';

create or replace function device_identity_reject_measurement_work_update()
returns trigger language plpgsql as $$
begin
 raise exception 'Measurement work membership and command receipts are immutable' using errcode='55000';
end;
$$;
drop trigger if exists device_identity_measurement_work_members_immutable on device_identity_measurement_work_members;
create trigger device_identity_measurement_work_members_immutable before update on device_identity_measurement_work_members
 for each row execute function device_identity_reject_measurement_work_update();
drop trigger if exists device_identity_measurement_work_commands_immutable on device_identity_measurement_work_commands;
create trigger device_identity_measurement_work_commands_immutable before update on device_identity_measurement_work_commands
 for each row execute function device_identity_reject_measurement_work_update();

-- Existing tenant removal fence, not a new authorization system. Authorized owner purge may DELETE.
do $$
declare table_name text;
begin
 foreach table_name in array array['device_identity_measurement_work','device_identity_measurement_work_members','device_identity_measurement_work_commands'] loop
  execute format('drop trigger if exists device_identity_cutoff_write on %I',table_name);
  execute format('create trigger device_identity_cutoff_write before insert or update on %I for each row execute function device_identity_reject_cutoff_write()',table_name);
 end loop;
end;
$$;
commit;
