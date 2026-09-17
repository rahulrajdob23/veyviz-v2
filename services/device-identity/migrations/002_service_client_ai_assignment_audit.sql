begin;

-- Assignment history contains normalized routing/validation metadata only, never credentials.
-- It has no automatic expiry; tenant erasure remains the owning deletion path.
create table if not exists device_identity_ai_assignment_audit (
  tenant_id text not null,
  client_id text not null,
  association_version bigint not null check (association_version > 0),
  actor_id text not null,
  occurred_at timestamptz not null default now(),
  action text not null check (action in ('disabled', 'active', 'unlinked')),
  before_assignment jsonb,
  after_assignment jsonb not null,
  primary key (tenant_id, client_id, association_version)
);

drop trigger if exists device_identity_cutoff_write on device_identity_ai_assignment_audit;
create trigger device_identity_cutoff_write before insert or update on device_identity_ai_assignment_audit
for each row execute function device_identity_reject_cutoff_write();

create or replace function device_identity_reject_assignment_audit_update()
returns trigger language plpgsql as $$
begin
  raise exception 'AI assignment audit entries are immutable' using errcode = '55000';
end;
$$;
drop trigger if exists device_identity_assignment_audit_immutable on device_identity_ai_assignment_audit;
create trigger device_identity_assignment_audit_immutable before update on device_identity_ai_assignment_audit
for each row execute function device_identity_reject_assignment_audit_update();

commit;
