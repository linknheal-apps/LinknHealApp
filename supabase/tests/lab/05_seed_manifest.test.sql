begin;
create extension if not exists pgtap with schema extensions;
select plan(18);
\ir cast.inc

-- CTL-03 positive controls: authorized actors first read seeded rows.
select tests.authenticate('10000000-0000-0000-0000-000000000005');
select is(auth.uid(), '10000000-0000-0000-0000-000000000005'::uuid, 'CTL-03 A identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-03 A runs as authenticated');
select is((select count(*)::int from public.users where id = auth.uid() and role = 'client'),
  1, 'CTL-03 A reads its seeded client row');
select is((select count(*)::int from public.entries where owner_id = auth.uid()
  and body->>'text' = 'SENTINEL::A::priv'), 1, 'CTL-03 A reads its seeded private entry');

select tests.authenticate('a2000000-0000-0000-0000-000000000010');
select is(auth.uid(), 'a2000000-0000-0000-0000-000000000010'::uuid, 'CTL-03 TH2 identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-03 TH2 runs as authenticated');
select is((select count(*)::int from public.therapist_client_links
  where therapist_id = auth.uid() and client_id = '10000000-0000-0000-0000-000000000009' and status = 'active'),
  1, 'CTL-03 TH2 reads its seeded I link');
select is((select count(*)::int from public.users where id = auth.uid() and role = 'therapist'),
  1, 'CTL-03 TH2 reads its seeded therapist row');

-- The remaining assertions are cast-integrity counts, not access-control attacks.
reset role;
select is((select count(*)::int from auth.users where email like '%@lab.invalid'), 10,
  'CTL-03 auth account count matches manifest');
select is((select count(*)::int from public.users), 10,
  'CTL-03 app account count matches manifest');
select is((select count(*)::int from public.users where role = 'client'), 8,
  'CTL-03 client count matches manifest');
select is((select count(*)::int from public.users where role = 'therapist'), 2,
  'CTL-03 therapist count matches manifest');
select is((select count(*)::int from public.users where id in (
  'c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000004',
  '10000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000006',
  '10000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000008',
  '10000000-0000-0000-0000-000000000009', 'a2000000-0000-0000-0000-000000000010'
)), 10, 'CTL-03 seeded account UUID set matches manifest');
select is((select count(*)::int from public.partner_links where status = 'active'), 2,
  'CTL-03 active partner-link count matches manifest');
select is((select count(*)::int from public.therapist_client_links where status = 'active'), 5,
  'CTL-03 active therapist-link count matches manifest');
select is((select count(*)::int from public.entries), 8,
  'CTL-03 entry count matches manifest');
select is((select count(*)::int from public.entries where body->>'text' like 'SENTINEL::%'), 8,
  'CTL-03 sentinel entry count matches manifest');
select is((select count(*)::int from public.entries where owner_id = 'c0000000-0000-0000-0000-000000000001'), 3,
  'CTL-03 C retains exactly its three manifest entries');

select * from finish();
rollback;
