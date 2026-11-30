begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- let the low-privilege roles write pgTAP's own temp bookkeeping tables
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
  ('e0000000-0000-0000-0000-000000000004', 'x@lab.invalid');

insert into public.users (id, role) values
  ('c0000000-0000-0000-0000-000000000001', 'client'),
  ('d0000000-0000-0000-0000-000000000002', 'client'),
  ('a1000000-0000-0000-0000-000000000003', 'therapist'),
  ('e0000000-0000-0000-0000-000000000004', 'client');

insert into public.partner_links (client_id, partner_id, status) values
  ('c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002', 'active');

insert into public.therapist_client_links (therapist_id, client_id, status) values
  ('a1000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', 'active');

insert into public.entries (id, owner_id, entry_type, body) values
  ('e1000000-0000-0000-0000-000000000101', 'c0000000-0000-0000-0000-000000000001', 'mood', '{"text":"SENTINEL::C::priv"}'),
  ('e2000000-0000-0000-0000-000000000102', 'c0000000-0000-0000-0000-000000000001', 'reflection', '{"text":"SENTINEL::C::toPartner"}'),
  ('e3000000-0000-0000-0000-000000000103', 'c0000000-0000-0000-0000-000000000001', 'mood', '{"text":"SENTINEL::C::toTH"}');

select is((select count(*)::int from auth.users where id in (
  'c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000004'
)), 4, 'CTL-01 seeded four auth users');
select is((select count(*)::int from public.users where id in (
  'c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000004'
)), 4, 'CTL-01 seeded four app users');
select is((select count(*)::int from public.partner_links where
  client_id = 'c0000000-0000-0000-0000-000000000001' and partner_id = 'd0000000-0000-0000-0000-000000000002' and status = 'active'),
  1, 'CTL-01 seeded the active C-D partner link');
select is((select count(*)::int from public.therapist_client_links where
  therapist_id = 'a1000000-0000-0000-0000-000000000003' and client_id = 'c0000000-0000-0000-0000-000000000001' and status = 'active'),
  1, 'CTL-01 seeded the active TH1-C therapist link');
select is((select count(*)::int from public.entries where owner_id = 'c0000000-0000-0000-0000-000000000001'
  and id in ('e1000000-0000-0000-0000-000000000101', 'e2000000-0000-0000-0000-000000000102', 'e3000000-0000-0000-0000-000000000103')),
  3, 'CTL-01 seeded C private, partner-share, and therapist-share entries');

select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'CTL-01 C identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-01 C runs as authenticated');
select public.share_entry('e2000000-0000-0000-0000-000000000102', 'd0000000-0000-0000-0000-000000000002');
select public.share_entry('e3000000-0000-0000-0000-000000000103', 'a1000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.entries where owner_id = 'c0000000-0000-0000-0000-000000000001'),
  3, 'CTL-01 C reads all three owned entries');
select is((select count(*)::int from public.shares where owner_id = 'c0000000-0000-0000-0000-000000000001'),
  2, 'CTL-01 C sees both created share rows');

select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'CTL-01 D identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-01 D runs as authenticated');
select is((select count(*)::int from public.entries where owner_id = 'c0000000-0000-0000-0000-000000000001'),
  1, 'CTL-01 D reads exactly one of C entries, the toPartner entry');
select is((select count(*)::int from public.entries where
  id = 'e2000000-0000-0000-0000-000000000102' and owner_id = 'c0000000-0000-0000-0000-000000000001'),
  1, 'CTL-01 D reads C toPartner entry');

select tests.authenticate('a1000000-0000-0000-0000-000000000003');
select is(auth.uid(), 'a1000000-0000-0000-0000-000000000003'::uuid, 'CTL-01 TH1 identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-01 TH1 runs as authenticated');
select is((select count(*)::int from public.therapist_client_links where
  therapist_id = 'a1000000-0000-0000-0000-000000000003' and client_id = 'c0000000-0000-0000-0000-000000000001'),
  1, 'CTL-01 TH1 reads its therapist-client link');
select is((select count(*)::int from public.shares where entry_id = 'e3000000-0000-0000-0000-000000000103'
  and shared_with_user_id = 'a1000000-0000-0000-0000-000000000003'),
  1, 'CTL-01 TH1 reads the share row for toTH');

select * from finish();
rollback;
