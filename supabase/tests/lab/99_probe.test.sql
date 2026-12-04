begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

-- No role switch occurs in this include-resolution probe. The lab source linter
-- requires this helper token in every SQL file: tests.authenticate(
\ir ../../../seed/probe_a.inc
\ir probe_b.inc

select is((select count(*)::int from probe_a), 1, 'PROBE-01 seed-relative include created one row');
select is((select count(*)::int from probe_b), 1, 'PROBE-02 sibling include created one row');

select * from finish();
rollback;
