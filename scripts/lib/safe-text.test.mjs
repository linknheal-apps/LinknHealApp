import test from 'node:test';
import assert from 'node:assert/strict';
import { redactText, safeText } from './safe-text.mjs';
import { scanEvidenceContent } from '../scan-evidence.mjs';

function makeFakeJwt(role) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'none', typ: 'JWT' });
  const payload = encode({ role });
  const signature = Buffer.from('synthetic-signature').toString('base64url');
  return header + '.' + payload + '.' + signature;
}

test('safeText preserves URL, password, trim, and non-string behavior', () => {
  const databaseUrl = 'postgresql://postgres:secret%20pass@localhost:5432/postgres';
  assert.equal(
    safeText('  url=' + databaseUrl + ' password=secret pass  ', databaseUrl),
    'url=<database-url-redacted> password=<redacted>',
  );
  assert.equal(safeText(null, databaseUrl), '');
  assert.equal(safeText(undefined, databaseUrl), '');
  assert.equal(safeText(42, null), '42');
});

test('redactText replaces and counts each secret type', () => {
  const databaseUrl = 'postgresql://postgres:db-pass-9X@localhost:5432/postgres';
  const jwt = makeFakeJwt('anon');
  const source = [
    databaseUrl,
    'password=db-pass-9X',
    jwt,
    'Authorization: Bearer synthetic-bearer-secret-123',
    'refresh_token=synthetic-refresh-123',
    'apikey: synthetic-apikey-secret-456',
  ].join('\n');
  const result = redactText(source, databaseUrl);
  assert.equal(result.redactions, 6);
  assert.equal(result.text.includes(databaseUrl), false);
  assert.equal(result.text.includes('db-pass-9X'), false);
  assert.equal(result.text.includes(jwt), false);
  assert.match(result.text, /Authorization: Bearer \[REDACTED\]/);
  assert.match(result.text, /refresh_token=\[REDACTED\]/);
  assert.match(result.text, /apikey: \[REDACTED\]/);
  assert.deepEqual(scanEvidenceContent(result.text, 'redacted.txt'), []);
});

test('clean text is byte-identical and redactions equal zero', () => {
  const clean = 'clean line\r\n  with spaces\n\n';
  assert.deepEqual(redactText(clean, null), { text: clean, redactions: 0 });
});

test('redactText preserves newlines and trailing whitespace', () => {
  const raw = 'first line\nAuthorization: Bearer synthetic-bearer-secret-123\r\n  \t';
  const result = redactText(raw, null);
  assert.equal(result.text, 'first line\nAuthorization: Bearer [REDACTED]\r\n  \t');
  assert.equal(result.redactions, 1);
});

test('ordinary TAP sample is unchanged', () => {
  const tap = 'ok 1 - BASE-02 policy is isolated\n';
  assert.deepEqual(redactText(tap, null), { text: tap, redactions: 0 });
});

test('redaction markers are not flagged by evidence scanner patterns', () => {
  const markers = [
    '[REDACTED]',
    '<jwt-redacted>',
    '<bearer-redacted>',
    '<refresh-token-redacted>',
    '<apikey-redacted>',
    '<database-url-redacted>',
    '<redacted>',
  ];
  for (const marker of markers) {
    assert.deepEqual(scanEvidenceContent(marker, 'marker.txt'), [], marker);
  }
});

test('scanner fake samples are redacted and no longer trigger scanner patterns', () => {
  const anon = makeFakeJwt('anon');
  const service = makeFakeJwt('service_role');
  const source = [
    anon,
    service,
    'refresh_token=synthetic-refresh-123',
    '"refresh_token": "[REDACTED]"',
    'refresh_token=<REDACTED>',
    'refresh_token=***',
    'Authorization: Bearer synthetic-bearer-secret-123',
    'apikey: synthetic-apikey-secret-456',
    'Authorization: Bearer <REDACTED>',
    'apikey: ***',
  ].join('\n');
  const result = redactText(source, null);
  assert.equal(result.redactions, 5);
  assert.deepEqual(scanEvidenceContent(result.text, 'redacted.txt'), []);
});

test('default postgres password stays in ordinary text while the complete URL is redacted', () => {
  const databaseUrl = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
  const ordinaryText = 'as postgres owner';
  const ordinaryResult = redactText(ordinaryText, databaseUrl);
  assert.equal(ordinaryResult.text, ordinaryText);
  assert.equal(ordinaryResult.redactions, 0);

  const urlResult = redactText('database=' + databaseUrl, databaseUrl);
  assert.equal(urlResult.text, 'database=[REDACTED]');
  assert.ok(urlResult.redactions >= 1);
});

test('standalone 16-character database password is redacted and counted', () => {
  const password = 'Zx9fLm2qWv7tRb4k';
  const databaseUrl = 'postgresql://postgres:' + password + '@127.0.0.1:54322/postgres';
  const result = redactText('password=' + password, databaseUrl);
  assert.equal(result.text, 'password=[REDACTED]');
  assert.equal(result.redactions, 1);
});
