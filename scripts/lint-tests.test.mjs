import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lintSqlSource, lintTestsDir } from './lint-tests.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lint-tests.mjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 15_000,
  });
}

test('clean SQL test file passes with zero findings and CLI exits 0', () => {
  const dir = makeTempDir('lint-tests-clean-');
  try {
    const file = path.join(dir, '01_clean.test.sql');
    fs.writeFileSync(
      file,
      [
        'begin;',
        'select plan(2);',
        '-- comments mentioning pass( or ok(true or skip( or todo( are ignored',
        '/* block comment with ok(true, "x") */',
        "select is(1, 1, 'real assertion');",
        "select throws_ok('select 1/0', '22012', null, 'div zero');",
        'rollback;',
        '',
      ].join('\n'),
      'utf8',
    );

    const { files, findings } = lintTestsDir(dir);
    assert.equal(files.length, 1);
    assert.deepEqual(findings, []);

    const cli = runCli([dir]);
    assert.equal(cli.status, 0);
    assert.match(cli.stdout, /LINT OK: 1 SQL file\(s\), 0 findings/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('planted vacuous file with pass(, ok(true, skip, and todo is caught with file:line and exits non-zero', () => {
  const dir = makeTempDir('lint-tests-vacuous-');
  try {
    const file = path.join(dir, '99_vacuous.test.sql');
    fs.writeFileSync(
      file,
      [
        'begin;',
        'select plan(5);',
        "select pass('fake pass');",
        "select ok(true, 'always true');",
        'select ok(',
        '  true,',
        "  'multiline always true'",
        ');',
        "select skip('not ready', 1);",
        "select todo('later', 1);",
        'rollback;',
        '',
      ].join('\n'),
      'utf8',
    );

    const { findings } = lintTestsDir(dir);
    assert.deepEqual(
      findings.map((f) => `${f.line}:${f.rule}`),
      ['3:pass(', '4:ok(true', '5:ok(true', '9:skip', '10:todo'],
    );

    const cli = runCli([dir]);
    assert.notEqual(cli.status, 0);
    assert.match(cli.stdout, /99_vacuous\.test\.sql:3: pass\(/);
    assert.match(cli.stdout, /99_vacuous\.test\.sql:4: ok\(true/);
    assert.match(cli.stdout, /99_vacuous\.test\.sql:5: ok\(true/);
    assert.match(cli.stdout, /99_vacuous\.test\.sql:9: skip/);
    assert.match(cli.stdout, /99_vacuous\.test\.sql:10: todo/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('file with a plan but zero assertions is caught', () => {
  const dir = makeTempDir('lint-tests-zero-asserts-');
  try {
    const file = path.join(dir, '02_empty_plan.test.sql');
    fs.writeFileSync(
      file,
      [
        'begin;',
        'select plan(3);',
        "-- select is(1, 1, 'commented out');",
        'rollback;',
        '',
      ].join('\n'),
      'utf8',
    );

    const findings = lintSqlSource(fs.readFileSync(file, 'utf8'), '02_empty_plan.test.sql');
    assert.deepEqual(findings, [
      { file: '02_empty_plan.test.sql', line: 2, rule: 'plan with zero assertions' },
    ]);

    const cli = runCli([dir]);
    assert.notEqual(cli.status, 0);
    assert.match(cli.stdout, /02_empty_plan\.test\.sql:2: plan with zero assertions/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('file with no plan (including no_plan()) is caught', () => {
  const dir = makeTempDir('lint-tests-no-plan-');
  try {
    const file = path.join(dir, '03_no_plan.test.sql');
    fs.writeFileSync(
      file,
      [
        'begin;',
        'select * from no_plan();',
        "select is(1, 1, 'ok');",
        'rollback;',
        '',
      ].join('\n'),
      'utf8',
    );

    const cli = runCli([dir]);
    assert.notEqual(cli.status, 0);
    assert.match(cli.stdout, /03_no_plan\.test\.sql:1: no plan/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing folder fails closed with non-zero exit', () => {
  const missing = path.join(os.tmpdir(), `lint-tests-missing-${Date.now()}`);
  assert.throws(() => lintTestsDir(missing), /missing or not a directory/i);

  const cli = runCli([missing]);
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr, /FAIL:/);
});

test('planted file with assertion inside rolled-back savepoint is caught with file:line', () => {
  const dir = makeTempDir('lint-tests-savepoint-');
  try {
    const file = path.join(dir, '04_savepoint.test.sql');
    fs.writeFileSync(
      file,
      [
        'begin;',
        'select plan(4);',
        "select is(1, 1, 'before savepoint');",
        'savepoint sp_tamper;',
        "select ok(1 = 1, 'lost assertion');",
        "select results_eq('select 1', 'select 1', 'also lost');",
        'rollback to savepoint sp_tamper;',
        "select has_table('public', 'entries', 'after rollback to savepoint');",
        'rollback;',
        '',
      ].join('\n'),
      'utf8',
    );

    const { findings } = lintTestsDir(dir);
    assert.deepEqual(
      findings.map((f) => `${f.line}:${f.rule}`),
      [
        '5:assertion inside rolled-back savepoint',
        '6:assertion inside rolled-back savepoint',
      ],
    );

    const cli = runCli([dir]);
    assert.notEqual(cli.status, 0);
    assert.match(cli.stdout, /04_savepoint\.test\.sql:5: assertion inside rolled-back savepoint/);
    assert.match(cli.stdout, /04_savepoint\.test\.sql:6: assertion inside rolled-back savepoint/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('planted files with plan(N) greater or smaller than top-level assertion count are caught with counted number', () => {
  const dir = makeTempDir('lint-tests-plan-mismatch-');
  try {
    const overFile = path.join(dir, '05_plan_over.test.sql');
    fs.writeFileSync(
      overFile,
      [
        'begin;',
        'select plan(5);',
        "select is(1, 1, 'one');",
        "select throws_ok($$select is(1, 1, 'nested in string')$$, '42501', null, 'two');",
        'rollback;',
        '',
      ].join('\n'),
      'utf8',
    );

    const underFile = path.join(dir, '06_plan_under.test.sql');
    fs.writeFileSync(
      underFile,
      [
        'begin;',
        'select plan(1);',
        "select is(1, 1, 'one');",
        "select isnt(1, 2, 'two');",
        "select lives_ok('select 1', 'three');",
        'rollback;',
        '',
      ].join('\n'),
      'utf8',
    );

    const { findings } = lintTestsDir(dir);
    assert.deepEqual(
      findings.map((f) => `${path.basename(f.file)}:${f.line}:${f.rule}`),
      [
        '05_plan_over.test.sql:2:plan mismatch (planned 5, counted 2)',
        '06_plan_under.test.sql:2:plan mismatch (planned 1, counted 3)',
      ],
    );

    const cli = runCli([dir]);
    assert.notEqual(cli.status, 0);
    assert.match(cli.stdout, /05_plan_over\.test\.sql:2: plan mismatch.*2/);
    assert.match(cli.stdout, /06_plan_under\.test\.sql:2: plan mismatch.*3/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('planted unnest file with correct plan exits 0 with WARN and uncountable summary line', () => {
  const dir = makeTempDir('lint-tests-unnest-ok-');
  try {
    const file = path.join(dir, '07_unnest_ok.test.sql');
    fs.writeFileSync(
      file,
      [
        'begin;',
        'select plan(3);',
        "select is(1, 1, 'plain check');",
        "select ok(t > 0, 'positive ' || t)",
        'from unnest(array[1, 2]) as t;',
        'rollback;',
        '',
      ].join('\n'),
      'utf8',
    );

    const { findings } = lintTestsDir(dir);
    assert.deepEqual(findings, [
      {
        file: '07_unnest_ok.test.sql',
        line: 2,
        rule: 'plan not countable (set-returning assertion)',
        severity: 'WARN',
      },
    ]);

    const cli = runCli([dir]);
    assert.equal(cli.status, 0);
    assert.match(
      cli.stdout,
      /WARN 07_unnest_ok\.test\.sql:2: plan not countable \(set-returning assertion\)/,
    );
    assert.match(cli.stdout, /1 file\(s\) with uncountable plan/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('planted unnest file with three plain assertions exceeding plan(2) fails with exit 1', () => {
  const dir = makeTempDir('lint-tests-unnest-extra-');
  try {
    const file = path.join(dir, '08_unnest_mismatch.test.sql');
    fs.writeFileSync(
      file,
      [
        'begin;',
        'select plan(2);',
        "select is(1, 1, 'plain one');",
        "select is(2, 2, 'plain two');",
        "select is(3, 3, 'plain three');",
        "select ok(t > 0, 'positive ' || t) from unnest(array[1, 2]) as t;",
        'rollback;',
        '',
      ].join('\n'),
      'utf8',
    );

    const { findings } = lintTestsDir(dir);
    assert.deepEqual(findings, [
      {
        file: '08_unnest_mismatch.test.sql',
        line: 2,
        rule: 'plan mismatch (planned 2, at least 3 countable)',
      },
    ]);

    const cli = runCli([dir]);
    assert.equal(cli.status, 1);
    assert.match(
      cli.stdout,
      /08_unnest_mismatch\.test\.sql:2: plan mismatch \(planned 2, at least 3 countable\)/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
