import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSafeChildEnv, validateDbUrl } from './db-url.mjs';

const refusals = [
  ['remote hostname', 'postgresql://user:synthetic-secret@example.com/db'],
  ['localhost host override', 'postgresql://user:synthetic-secret@localhost/db?host=remote'],
  ['localhost hostaddr override', 'postgresql://user:synthetic-secret@localhost/db?hostaddr=8.8.8.8'],
  ['service override', 'postgresql://user:synthetic-secret@localhost/db?service=x'],
  ['passfile override', 'postgresql://user:synthetic-secret@localhost/db?passfile=x'],
  ['other query parameter', 'postgresql://user:synthetic-secret@localhost/db?options=x'],
  ['multi-host', 'postgresql://user:synthetic-secret@localhost,example.com/db'],
  ['wrong protocol', 'mysql://user:synthetic-secret@localhost/db'],
  ['missing database', 'postgresql://user:synthetic-secret@localhost/'],
  ['non-numeric port', 'postgresql://user:synthetic-secret@localhost:abc/db'],
  ['empty port', 'postgresql://user:synthetic-secret@localhost:/db'],
  ['keyword connection string', 'host=example.com dbname=x'],
  ['empty string', ''],
];

for (const [name, value] of refusals) {
  test(`DBURL-01 refuses ${name}`, () => {
    assert.equal(validateDbUrl(value).ok, false);
  });
}

test('DBURL-01 accepts standard local PostgreSQL URL', () => {
  const result = validateDbUrl('postgresql://postgres:postgres@127.0.0.1:54322/postgres');
  assert.equal(result.ok, true);
  assert.equal(result.parts.hostname, '127.0.0.1');
  assert.equal(result.parts.port, '54322');
  assert.equal(result.parts.database, 'postgres');
  assert.equal(result.parts.connectionString, 'postgresql://postgres:postgres@127.0.0.1:54322/postgres');
});

test('DBURL-01 accepts IPv6 loopback and localhost variants', () => {
  const ipv6 = validateDbUrl('postgres://user:pass@[::1]:5432/db');
  assert.equal(ipv6.ok, true);
  assert.equal(ipv6.parts.connectionString, 'postgresql://user:pass@[::1]:5432/db');
  assert.equal(validateDbUrl('postgres://user:pass@localhost/db').ok, true);
});

test('DBURL-01 refusal reason never contains password or full URL', () => {
  const secret = 'synthetic-secret-do-not-print';
  const url = `postgresql://user:${secret}@localhost/db?host=remote`;
  const result = validateDbUrl(url);
  assert.equal(result.ok, false);
  assert.equal(result.reason.includes(secret), false);
  assert.equal(result.reason.includes(url), false);
});

test('DBURL-02 child env removes libpq overrides and retains unrelated values', () => {
  const blocked = ['PGHOST', 'PGHOSTADDR', 'PGSERVICE', 'PGSERVICEFILE', 'PGPASSFILE', 'PGSYSCONFDIR', 'PGOPTIONS'];
  const input = Object.fromEntries(blocked.map((name) => [name, `synthetic-${name}`]));
  input.KEEP_ME = 'synthetic-value';
  const safe = buildSafeChildEnv(input);
  for (const name of blocked) assert.equal(Object.hasOwn(safe, name), false, `${name} should be removed`);
  assert.equal(safe.KEEP_ME, 'synthetic-value');
  assert.equal(input.PGHOST, 'synthetic-PGHOST');
});
