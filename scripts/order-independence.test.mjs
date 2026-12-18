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
  let namespaceChecks = 0;
  try {
    const result = await runControl({ tmpRoot: temp, psql: async ({ sql, file }) => {
      if (sql?.startsWith('drop schema')) return { status: 0, output: '' };
      if (sql?.includes('to_regnamespace')) {
        namespaceChecks += 1;
        return { status: 0, output: namespaceChecks === 1 ? 'true' : 'false' };
      }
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
    const result = await evaluateOrderIndependence({ files: [path.join(temp, 'one.sql')], normal: [], beforeHash: 'same', dbUrl: 'postgresql://example.invalid/db', isLocalHost: () => false, runDir, psql: async (call) => { calls.push(call); return { status: 0, output: '[]' }; } });
    assert.equal(result.ok, false);
    assert.match(result.reasons.join(' '), /not local/);
    assert.equal(calls.length, 0);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('SUR-16 evaluation detects reversed TAP order dependence and accepts parity as its positive control', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sur16-parity-'));
  const files = [path.join(temp, 'suite-a.sql'), path.join(temp, 'suite-b.sql')];
  const normal = [{ id: 'SUR-16', status: 'pass', count: 2 }];
  const runEvaluation = async ({ differs, name }) => {
    const runDir = path.join(temp, name);
    fs.mkdirSync(path.join(runDir, 'tap-reversed'), { recursive: true });
    let markerExists = false;
    const psql = async ({ sql, file }) => {
      if (sql?.includes('json_agg')) return { status: 0, output: '[]' };
      if (sql?.startsWith('drop schema')) { markerExists = false; return { status: 0, output: '' }; }
      if (sql?.includes('to_regnamespace')) return { status: 0, output: 'true' };
      if (file?.endsWith('suite-a.sql') || file?.endsWith('suite-b.sql')) {
        const assertion = differs && file.endsWith('suite-b.sql')
          ? 'not ok 1 - SUR-16 sample assertion'
          : 'ok 1 - SUR-16 sample assertion';
        return { status: 0, output: `1..1\n${assertion}\n` };
      }
      if (file?.endsWith('a.sql')) { markerExists = true; return { status: 0, output: '' }; }
      if (file?.endsWith('b.sql')) {
        return { status: 0, output: markerExists
          ? '1..1\nnot ok 1 - SUR-16 scratch marker absent\n'
          : '1..1\nok 1 - SUR-16 scratch marker absent\n' };
      }
      return { status: 0, output: '' };
    };
    return evaluateOrderIndependence({ files, normal, beforeHash: policyHash([]), dbUrl: 'postgresql://localhost/db', isLocalHost: () => true, psql, runDir });
  };

  try {
    const negative = await runEvaluation({ differs: true, name: 'negative' });
    assert.equal(negative.ok, false);
    assert.ok(negative.reasons.some((reason) => reason.includes('result parity differs')));

    const positive = await runEvaluation({ differs: false, name: 'positive' });
    assert.equal(positive.ok, true);
    assert.equal(positive.parity.compared, 1);
    assert.equal(positive.reasons.some((reason) => reason.includes('result parity differs')), false);
    assert.deepEqual(positive.parity.differences, []);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('SUR-16 runtime control refuses a pre-existing unique scratch schema without dropping it', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sur16-existing-schema-'));
  const calls = [];
  try {
    const result = await runControl({ tmpRoot: temp, psql: async (call) => {
      calls.push(call);
      if (call.sql?.includes('to_regnamespace')) return { status: 0, output: 'false' };
      return { status: 0, output: '' };
    } });
    assert.equal(result.detected, false);
    assert.equal(calls.some((call) => call.sql?.toLowerCase().includes('drop schema')), false);
    assert.equal(calls.length, 1);
    assert.match(calls[0].sql, /lab_scratch_[a-f0-9]{8}/);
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

test('SUR-16 fails closed on malformed reversed TAP (gap, Bail out!, # SKIP)', async () => {
  const badOutputs = [
    '1..2\nok 1 - SUR-16 a\nok 3 - SUR-16 b\n',
    '1..1\nok 1 - SUR-16 a\nBail out! error\n',
    '1..1\nok 1 - SUR-16 a # SKIP reason\n',
  ];
  for (const badOutput of badOutputs) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sur16-badtap-'));
    try {
      const runDir = path.join(temp, 'run');
      fs.mkdirSync(path.join(runDir, 'tap-reversed'), { recursive: true });
      const files = [path.join(temp, 'suite-a.sql')];
      let markerExists = false;
      const result = await evaluateOrderIndependence({
        files,
        normal: [{ id: 'SUR-16', status: 'pass', count: badOutput.includes('1..2') ? 2 : 1 }],
        beforeHash: policyHash([]),
        dbUrl: 'postgresql://localhost/db',
        isLocalHost: () => true,
        runDir,
        psql: async ({ sql, file }) => {
          if (sql?.includes('json_agg')) return { status: 0, output: '[]' };
          if (sql?.startsWith('drop schema')) { markerExists = false; return { status: 0, output: '' }; }
          if (sql?.includes('to_regnamespace')) return { status: 0, output: 'true' };
          if (file?.endsWith('suite-a.sql')) return { status: 0, output: badOutput };
          if (file?.endsWith('a.sql')) { markerExists = true; return { status: 0, output: '' }; }
          if (file?.endsWith('b.sql')) {
            return { status: 0, output: markerExists ? '1..1\nnot ok 1 - SUR-16 scratch marker absent\n' : '1..1\nok 1 - SUR-16 scratch marker absent\n' };
          }
          return { status: 0, output: '' };
        },
      });
      assert.equal(result.ok, false);
      assert.ok(result.reasons.some((reason) => reason.includes('incomplete or failed')));
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  }
});

test('SUR-16 runControl fails closed when b.sql emits malformed TAP', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sur16-ctrl-badtap-'));
  try {
    const result = await runControl({ tmpRoot: temp, psql: async ({ file, sql }) => {
      if (sql?.includes('to_regnamespace')) return { status: 0, output: 'true' };
      if (file?.endsWith('b.sql')) return { status: 0, output: '1..1\nok 1 - SUR-16 scratch marker absent\nBail out! broken\n' };
      return { status: 0, output: '' };
    } });
    assert.equal(result.detected, false);
    assert.equal(result.ba, 'fail');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('SUR-16 redacts secrets in tap-reversed output while preserving raw parity parsing', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sur16-redact-'));
  const files = [path.join(temp, 'suite-a.sql')];
  const normal = [{ id: 'SUR-16', status: 'pass', count: 1 }];
  const bearerSecret = 'synthetic-bearer-secret-123';
  const refreshSecret = 'synthetic-refresh-123';
  const runDir = path.join(temp, 'run');
  fs.mkdirSync(path.join(runDir, 'tap-reversed'), { recursive: true });
  let markerExists = false;
  const psql = async ({ sql, file }) => {
    if (sql?.includes('json_agg')) return { status: 0, output: '[]' };
    if (sql?.startsWith('drop schema')) { markerExists = false; return { status: 0, output: '' }; }
    if (sql?.includes('to_regnamespace')) return { status: 0, output: 'true' };
    if (file?.endsWith('suite-a.sql')) {
      return {
        status: 0,
        output: `1..1\n# Authorization: Bearer ${bearerSecret}\n# refresh_token=${refreshSecret}\nok 1 - SUR-16 sample assertion\n`,
      };
    }
    if (file?.endsWith('a.sql')) { markerExists = true; return { status: 0, output: '' }; }
    if (file?.endsWith('b.sql')) {
      return {
        status: 0,
        output: markerExists
          ? '1..1\nnot ok 1 - SUR-16 scratch marker absent\n'
          : '1..1\nok 1 - SUR-16 scratch marker absent\n',
      };
    }
    return { status: 0, output: '' };
  };

  try {
    const result = await evaluateOrderIndependence({
      files,
      normal,
      beforeHash: policyHash([]),
      dbUrl: 'postgresql://localhost/db',
      isLocalHost: () => true,
      psql,
      runDir,
    });
    const writtenTap = fs.readFileSync(path.join(runDir, 'tap-reversed', 'suite-a.sql.tap'), 'utf8');
    assert.equal(writtenTap.includes(bearerSecret), false);
    assert.equal(writtenTap.includes(refreshSecret), false);
    assert.match(writtenTap, /Authorization: Bearer \[REDACTED\]/);
    assert.match(writtenTap, /refresh_token=\[REDACTED\]/);
    assert.ok(result.redactions >= 1);
    assert.equal(result.ok, true);
    assert.deepEqual(result.parity, { compared: 1, differences: [] });
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
