import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareResults, controlDetected, evaluateOrderIndependence, policyHash, reverseOrder, runControl } from './order-independence.mjs';

test('SUR-16 reverse helper returns a reversed copy', () => {
  const source = ['a', 'b', 'c'];
  assert.deepEqual(reverseOrder(source), ['c', 'b', 'a']);
  assert.deepEqual(source, ['a', 'b', 'c']);
});

test('SUR-16 parity detects status, count, and missing IDs', () => {
  assert.deepEqual(compareResults([{ id: 'A', status: 'pass', count: 2 }], [{ id: 'A', status: 'pass', count: 2 }]), { compared: 1, differences: [] });
  assert.deepEqual(compareResults([{ id: 'A', status: 'pass', count: 2 }], [{ id: 'A', status: 'fail', count: 2 }]).differences, ['A']);
  assert.deepEqual(compareResults([{ id: 'A', status: 'pass', count: 2 }], [{ id: 'A', status: 'pass', count: 3 }]).differences, ['A']);
  assert.deepEqual(compareResults([{ id: 'A', status: 'pass', count: 2 }], []).differences, ['A']);
});

test('SUR-16 policy hash is stable and changes with a policy row', () => {
  const rows = [{ schema: 'public', table: 'entries', polname: 'own', polcmd: 'r' }];
  assert.equal(policyHash(rows), policyHash([...rows]));
  assert.notEqual(policyHash(rows), policyHash([{ ...rows[0], polcmd: 'a' }]));
});

test('SUR-16 control verdict accepts only B,A pass and A,B fail', () => {
  assert.equal(controlDetected('pass', 'fail'), true);
  assert.equal(controlDetected('pass', 'pass'), false);
  assert.equal(controlDetected('fail', 'fail'), false);
  assert.equal(controlDetected('fail', 'pass'), false);
});

test('SUR-16 runtime control fails when scratch cleanup cannot be verified', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sur16-unit-'));
  try {
    const result = await runControl({ tmpRoot: temp, psql: async ({ sql, file }) => {
      if (sql?.startsWith('drop schema')) return { status: 0, output: '' };
      if (sql?.includes('to_regnamespace')) return { status: 0, output: 'false' };
      if (file?.endsWith('b.sql')) return { status: 0, output: '1..1\nok 1 - SUR-16 scratch marker absent\n' };
      return { status: 0, output: '' };
    } });
    assert.equal(result.detected, false);
    assert.equal(result.cleanupVerified, false);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('SUR-16 non-local database is a failure without running control', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sur16-unit-'));
  try {
    const runDir = path.join(temp, 'evidence');
    fs.mkdirSync(runDir);
    const calls = [];
    const result = await evaluateOrderIndependence({ files: [], normal: [], beforeHash: 'same', dbUrl: 'postgresql://example.invalid/db', isLocalHost: () => false, runDir, psql: async (call) => { calls.push(call); return { status: 0, output: '[]' }; } });
    assert.equal(result.ok, false);
    assert.match(result.reasons.join(' '), /not local/);
    assert.equal(calls.some((call) => call.file), false);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('SUR-16 control scratch files are outside the repo and always removed', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sur16-unit-'));
  const seen = [];
  try {
    const result = await runControl({ tmpRoot: temp, psql: async ({ file, sql }) => {
      if (file) {
        seen.push(file);
        if (file.endsWith('b.sql')) return { status: 0, output: '1..1\nok 1 - SUR-16 scratch marker absent\n' };
      }
      if (sql?.includes('to_regnamespace')) return { status: 0, output: 'true' };
      return { status: 0, output: '' };
    } });
    assert.equal(result.detected, false);
    assert.equal(seen.length, 3);
    assert.ok(seen.every((file) => file.startsWith(temp)));
    assert.deepEqual(fs.readdirSync(temp), []);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
