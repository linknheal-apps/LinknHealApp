import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanEvidenceDir } from './scan-evidence.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'scan-evidence.mjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeFakeJwt(role) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'none', typ: 'JWT' });
  const payload = encode({ role });
  const signature = Buffer.from('synthetic-signature').toString('base64url');
  return `${header}.${payload}.${signature}`;
}

function runCli(dir) {
  return spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8', timeout: 15_000 });
}

test('detects anon and service-role JWTs without printing token text', () => {
  const dir = makeTempDir('scan-evidence-jwts-');
  try {
    const anon = makeFakeJwt('anon');
    const service = makeFakeJwt('service_role');
    fs.writeFileSync(path.join(dir, 'tokens.txt'), `${anon}\n${service}\n`, 'utf8');
    const { hits } = scanEvidenceDir(dir);
    assert.deepEqual(hits.map((hit) => hit.label), ['jwt', 'jwt']);
    const cli = runCli(dir);
    assert.equal(cli.status, 1);
    assert.match(cli.stdout, /tokens\.txt:1: jwt/);
    assert.match(cli.stdout, /tokens\.txt:2: jwt/);
    assert.equal(`${cli.stdout}${cli.stderr}`.includes(anon), false);
    assert.equal(`${cli.stdout}${cli.stderr}`.includes(service), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detects refresh-token values but accepts each exact redacted placeholder', () => {
  const dir = makeTempDir('scan-evidence-refresh-');
  try {
    fs.writeFileSync(path.join(dir, 'tokens.txt'), [
      'refresh_token=synthetic-refresh-123',
      '"refresh_token": "[REDACTED]"',
      'refresh_token=<REDACTED>',
      'refresh_token=***',
    ].join('\n'), 'utf8');
    const { hits } = scanEvidenceDir(dir);
    assert.deepEqual(hits, [{ file: 'tokens.txt', line: 1, label: 'refresh_token' }]);
    const cli = runCli(dir);
    assert.equal(cli.status, 1);
    assert.match(cli.stdout, /tokens\.txt:1: refresh_token/);
    assert.equal(`${cli.stdout}${cli.stderr}`.includes('synthetic-refresh-123'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detects Bearer and apikey header values without printing them', () => {
  const dir = makeTempDir('scan-evidence-headers-');
  try {
    const bearer = 'synthetic-bearer-secret-123';
    const apiKey = 'synthetic-apikey-secret-456';
    fs.writeFileSync(path.join(dir, 'headers.txt'), `Authorization: Bearer ${bearer}\napikey: ${apiKey}\nAuthorization: Bearer <REDACTED>\napikey: ***\n`, 'utf8');
    const cli = runCli(dir);
    assert.equal(cli.status, 1);
    assert.match(cli.stdout, /headers\.txt:1: authorization_bearer/);
    assert.match(cli.stdout, /headers\.txt:2: apikey/);
    assert.equal(`${cli.stdout}${cli.stderr}`.includes(bearer), false);
    assert.equal(`${cli.stdout}${cli.stderr}`.includes(apiKey), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('clean directory passes with zero hits', () => {
  const dir = makeTempDir('scan-evidence-clean-');
  try {
    fs.writeFileSync(path.join(dir, 'summary.txt'), 'No credentials here.\n', 'utf8');
    const { files, hits } = scanEvidenceDir(dir);
    assert.equal(files.length, 1);
    assert.deepEqual(hits, []);
    const cli = runCli(dir);
    assert.equal(cli.status, 0);
    assert.match(cli.stdout, /SCAN OK: 1 file\(s\), 0 hits/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing directory fails', () => {
  const missing = path.join(os.tmpdir(), `scan-evidence-missing-${Date.now()}`);
  assert.throws(() => scanEvidenceDir(missing), /missing or not a directory/i);
  const cli = runCli(missing);
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /FAIL:/);
});

test('empty directory fails as incomplete evidence', () => {
  const dir = makeTempDir('scan-evidence-empty-');
  try {
    assert.throws(() => scanEvidenceDir(dir), /empty/i);
    const cli = runCli(dir);
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /empty/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
