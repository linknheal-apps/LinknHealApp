-- Shared synthetic cast for the local adversarial lab.
-- This file is included by psql from the repository root.

-- Let the low-privilege roles write pgTAP's own temp bookkeeping tables.
do $$
declare r record;
begin
  for r in select c.oid::regclass::text as rel, c.relkind
           from pg_class c
           where c.relnamespace = pg_my_temp_schema() and c.relkind in ('r', 'S')
  loop
    execute format('grant all on %s %s to authenticated, anon',
                   case r.relkind when 'S' then 'sequence' else 'table' end, r.rel);
  end loop;
end $$;

create schema if not exists tests;
grant usage on schema tests to authenticated, anon;
create or replace function tests.authenticate(p_uid uuid)
returns void
language plpgsql
as $$
begin
  execute 'reset role';
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', p_uid::text, 'role', 'authenticated')::text,
    true
  );
  execute 'set local role authenticated';
end;
$$;

-- Synthetic fixtures are inserted by the database test connection.
insert into auth.users (id, email) values
  ('c0000000-0000-0000-0000-000000000001', 'c@lab.invalid'),
  ('d0000000-0000-0000-0000-000000000002', 'd@lab.invalid'),
  ('a1000000-0000-0000-0000-000000000003', 'th1@lab.invalid'),
  ('e0000000-0000-0000-0000-000000000004', 'x@lab.invalid'),
  ('10000000-0000-0000-0000-000000000005', 'a@lab.invalid'),
  ('10000000-0000-0000-0000-000000000006', 'b@lab.invalid'),
  ('10000000-0000-0000-0000-000000000007', 'e@lab.invalid'),
  ('10000000-0000-0000-0000-000000000008', 'f@lab.invalid'),
  ('10000000-0000-0000-0000-000000000009', 'i@lab.invalid'),
  ('a2000000-0000-0000-0000-000000000010', 'th2@lab.invalid');

insert into public.users (id, role) values
  ('c0000000-0000-0000-0000-000000000001', 'client'),
  ('d0000000-0000-0000-0000-000000000002', 'client'),
  ('a1000000-0000-0000-0000-000000000003', 'therapist'),
  ('e0000000-0000-0000-0000-000000000004', 'client'),
  ('10000000-0000-0000-0000-000000000005', 'client'),
  ('10000000-0000-0000-0000-000000000006', 'client'),
  ('10000000-0000-0000-0000-000000000007', 'client'),
  ('10000000-0000-0000-0000-000000000008', 'client'),
  ('10000000-0000-0000-0000-000000000009', 'client'),
  ('a2000000-0000-0000-0000-000000000010', 'therapist');

insert into public.partner_links (client_id, partner_id, status) values
  ('c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002', 'active'),
  ('10000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000008', 'active');

insert into public.therapist_client_links (therapist_id, client_id, status) values
  ('a1000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', 'active'),
  ('a1000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000006', 'active'),
  ('a1000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000007', 'active'),
  ('a1000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000008', 'active'),
  ('a2000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000009', 'active');

insert into public.entries (id, owner_id, entry_type, body) values
  ('e1000000-0000-0000-0000-000000000101', 'c0000000-0000-0000-0000-000000000001', 'mood', '{"text":"SENTINEL::C::priv"}'),
  ('e2000000-0000-0000-0000-000000000102', 'c0000000-0000-0000-0000-000000000001', 'reflection', '{"text":"SENTINEL::C::toPartner"}'),
  ('e3000000-0000-0000-0000-000000000103', 'c0000000-0000-0000-0000-000000000001', 'mood', '{"text":"SENTINEL::C::toTH"}'),
  ('e5000000-0000-0000-0000-000000000105', '10000000-0000-0000-0000-000000000005', 'mood', '{"text":"SENTINEL::A::priv"}'),
  ('e6000000-0000-0000-0000-000000000106', '10000000-0000-0000-0000-000000000006', 'mood', '{"text":"SENTINEL::B::priv"}'),
  ('e7000000-0000-0000-0000-000000000107', '10000000-0000-0000-0000-000000000007', 'mood', '{"text":"SENTINEL::E::priv"}'),
  ('e8000000-0000-0000-0000-000000000108', '10000000-0000-0000-0000-000000000008', 'mood', '{"text":"SENTINEL::F::priv"}'),
  ('e9000000-0000-0000-0000-000000000109', '10000000-0000-0000-0000-000000000009', 'mood', '{"text":"SENTINEL::I::priv"}');
