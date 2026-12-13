import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTap } from './tap.mjs';

test('TAP valid leading plan parses assertions and returns valid=true', () => {
  const parsed = parseTap('1..2\nok 1 - CTL-01 first\nnot ok 2 - BASE-02 second\n');
  assert.equal(parsed.valid, true);
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.planned, 2);
  assert.equal(parsed.planLineCount, 1);
  assert.equal(parsed.bailedOut, false);
  assert.deepEqual(parsed.assertions, [
    { number: 1, ok: true, name: 'CTL-01 first', directive: null },
    { number: 2, ok: false, name: 'BASE-02 second', directive: null },
  ]);
});

test('TAP missing plan fails closed', () => {
  const parsed = parseTap('ok 1 - CTL-01 first\n');
  assert.equal(parsed.valid, false);
  assert.ok(parsed.issues.includes('expected exactly one TAP plan line'));
});

test('TAP two plans fail closed', () => {
  const parsed = parseTap('1..1\nok 1 - CTL-01 first\n1..1\n');
  assert.equal(parsed.valid, false);
  assert.equal(parsed.planLineCount, 2);
  assert.ok(parsed.issues.includes('expected exactly one TAP plan line'));
});

test('TAP plan between assertions fails closed', () => {
  const parsed = parseTap('ok 1 - CTL-01 first\n1..2\nok 2 - BASE-02 second\n');
  assert.equal(parsed.valid, false);
  assert.ok(parsed.issues.includes('TAP plan line cannot appear between assertions'));
});

test('TAP plan at the end is valid', () => {
  const parsed = parseTap('ok 1 - CTL-01 first\nok 2 - BASE-02 second\n1..2\n');
  assert.equal(parsed.valid, true);
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.planned, 2);
});

test('TAP numbering gap fails closed', () => {
  const parsed = parseTap('1..2\nok 1 - CTL-01 first\nok 3 - BASE-02 third\n');
  assert.equal(parsed.valid, false);
  assert.ok(parsed.issues.includes('assertion numbers are not sequential'));
});

test('TAP duplicate assertion numbers fail closed', () => {
  const parsed = parseTap('1..2\nok 1 - CTL-01 first\nok 1 - BASE-02 dup\n');
  assert.equal(parsed.valid, false);
  assert.ok(parsed.issues.includes('assertion numbers are not sequential'));
});

test('TAP numbering starting at 2 fails closed', () => {
  const parsed = parseTap('1..2\nok 2 - CTL-01 second\nok 3 - BASE-02 third\n');
  assert.equal(parsed.valid, false);
  assert.ok(parsed.issues.includes('assertion numbers are not sequential'));
});

test('TAP out-of-order assertion numbers fail closed', () => {
  const parsed = parseTap('1..2\nok 2 - CTL-01 second\nok 1 - BASE-02 first\n');
  assert.equal(parsed.valid, false);
  assert.ok(parsed.issues.includes('assertion numbers are not sequential'));
});

test('TAP Bail out! fails closed even when plan and assertions match', () => {
  const parsed = parseTap('1..1\nok 1 - CTL-01 first\nBail out! database connection lost\n');
  assert.equal(parsed.valid, false);
  assert.equal(parsed.bailedOut, true);
  assert.ok(parsed.issues.includes('TAP output contains Bail out!'));
});

test('TAP ok with # SKIP directive fails closed', () => {
  const parsed = parseTap('1..1\nok 1 - CTL-01 skipped check # SKIP not supported\n');
  assert.equal(parsed.valid, false);
  assert.equal(parsed.assertions[0].directive, 'SKIP');
  assert.ok(parsed.issues.includes('TAP directive (TODO/SKIP) is not allowed'));
});

test('TAP not ok with # TODO directive fails closed', () => {
  const parsed = parseTap('1..1\nnot ok 1 - BASE-02 pending fix # TODO later\n');
  assert.equal(parsed.valid, false);
  assert.equal(parsed.assertions[0].directive, 'TODO');
  assert.ok(parsed.issues.includes('TAP directive (TODO/SKIP) is not allowed'));
});

test('TAP plain #12 in assertion name stays valid', () => {
  const parsed = parseTap('1..1\nok 1 - CTL-01 issue #12 holds\n');
  assert.equal(parsed.valid, true);
  assert.equal(parsed.assertions[0].name, 'CTL-01 issue #12 holds');
  assert.equal(parsed.assertions[0].directive, null);
});

test('TAP malformed ok line fails closed', () => {
  const parsed = parseTap('1..1\nok - missing number\n');
  assert.equal(parsed.valid, false);
  assert.ok(parsed.issues.includes('malformed assertion line'));
});

test('TAP empty string fails closed', () => {
  const parsed = parseTap('');
  assert.equal(parsed.valid, false);
  assert.equal(parsed.assertions.length, 0);
});

test('TAP null and undefined inputs never throw and return valid=false', () => {
  for (const input of [null, undefined, 42]) {
    const parsed = parseTap(input);
    assert.equal(parsed.valid, false);
    assert.deepEqual(parsed.assertions, []);
    assert.equal(parsed.planned, null);
    assert.equal(parsed.planLineCount, 0);
    assert.equal(parsed.bailedOut, false);
  }
});

test('TAP CRLF and leading spaces are accepted', () => {
  const parsed = parseTap('  1..2\r\n  ok 1 - CTL-01 safe\r\n  not ok 2 - BASE-02 leaked\r\n');
  assert.equal(parsed.valid, true);
  assert.equal(parsed.assertions.length, 2);
});

test('TAP 1..0 plan fails closed', () => {
  const parsed = parseTap('1..0\n');
  assert.equal(parsed.valid, false);
  assert.equal(parsed.planned, 0);
  assert.ok(parsed.issues.includes('TAP plan must be at least 1'));
});

test('TAP assertion count mismatch fails closed', () => {
  const parsed = parseTap('1..3\nok 1 - CTL-01 one\nok 2 - CTL-02 two\n');
  assert.equal(parsed.valid, false);
  assert.ok(parsed.issues.includes('assertion count does not match the plan'));
});

test('TAP benign non-TAP lines (blanks, UUIDs, # diagnostics) are ignored', () => {
  const raw = [
    '',
    '1..2',
    'c0000000-0000-0000-0000-000000000001',
    '# diagnostic line with #12',
    'ok 1 - first check',
    '',
    'ok 2 - second check',
  ].join('\n');
  const parsed = parseTap(raw);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.assertions.length, 2);
});

test('TAP requireTestId enforces leading test ID only when enabled', () => {
  const raw = '1..1\nok 1 - plain assertion without id\n';
  assert.equal(parseTap(raw).valid, true);
  assert.equal(parseTap(raw, { requireTestId: false }).valid, true);
  const strict = parseTap(raw, { requireTestId: true });
  assert.equal(strict.valid, false);
  assert.ok(strict.issues.includes('assertion description is missing a valid leading test ID'));
  assert.equal(parseTap('1..1\nok 1 - BASE-02 valid id\n', { requireTestId: true }).valid, true);
});

test('TAP exitCode option fails closed when non-zero', () => {
  const raw = '1..1\nok 1 - CTL-01 ok\n';
  assert.equal(parseTap(raw, { exitCode: 0 }).valid, true);
  assert.equal(parseTap(raw, { exitCode: 1 }).valid, false);
  assert.equal(parseTap(raw, { exitCode: null }).valid, false);
});
