import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkBaseline,
  classifyAttack,
  flippedIds,
  parseTap,
  restoredGreen,
  snapshotsMatch,
} from './lib/mutant-logic.mjs';

const tap = (lines, plan = lines.length) => `${lines.join('\n')}\n1..${plan}\n`;

test('D1 array expected IDs both flipped => KILLED and reports both names', () => {
  const parsed = parseTap(tap(['not ok 1 - BASE-02 C private entry leaked', 'not ok 2 - BASE-04 therapist entry leaked']));
  assert.deepEqual(classifyAttack({ parsed, expected: ['BASE-02', 'BASE-04'], controlPrefix: 'CTL-' }), {
    class: 'KILLED', flipped: 'BASE-02 C private entry leaked; BASE-04 therapist entry leaked', reason: null,
  });
});

test('D1 array expected ID missing => SURVIVED and names the missing ID', () => {
  const result = classifyAttack({
    parsed: parseTap(tap(['not ok 1 - BASE-02 C private entry leaked', 'ok 2 - BASE-04 therapist entry safe'])),
    expected: ['BASE-02', 'BASE-04'], controlPrefix: 'CTL-',
  });
  assert.equal(result.class, 'SURVIVED');
  assert.match(result.reason, /BASE-04/);
});

test('D1 string expected ID flipped => KILLED', () => {
  assert.equal(classifyAttack({ parsed: parseTap('1..1\nnot ok 1 - BASE-08 share forged\n'), expected: 'BASE-08', controlPrefix: 'CTL-' }).class, 'KILLED');
});

test('D3 MUT-03 BASE-09 rejection flips while linked-share positive control and CTLs stay green', () => {
  const parsed = parseTap(tap([
    'ok 1 - BASE-09 C shares with linked D',
    'not ok 2 - BASE-09 C cannot share with unlinked X',
    'ok 3 - CTL-02 authenticated positive control',
  ]));
  assert.deepEqual(classifyAttack({
    parsed,
    expected: 'BASE-09',
    controlPrefix: 'CTL-',
    positiveControlNames: ['BASE-09 C shares with linked D'],
  }), {
    class: 'KILLED',
    flipped: 'BASE-09 C cannot share with unlinked X',
    reason: null,
  });
});

test('D3 MUT-03 flipped linked-share positive control is INVALID', () => {
  const parsed = parseTap(tap([
    'not ok 1 - BASE-09 C shares with linked D',
    'not ok 2 - BASE-09 C cannot share with unlinked X',
    'ok 3 - CTL-02 authenticated positive control',
  ]));
  assert.equal(classifyAttack({
    parsed,
    expected: 'BASE-09',
    controlPrefix: 'CTL-',
    positiveControlNames: ['BASE-09 C shares with linked D'],
  }).class, 'INVALID');
});

test('D1 no expected IDs flipped => SURVIVED', () => {
  assert.equal(classifyAttack({ parsed: parseTap('1..1\nok 1 - BASE-08 share safe\n'), expected: 'BASE-08', controlPrefix: 'CTL-' }).class, 'SURVIVED');
});

test('D1 CTL assertion flipped => INVALID', () => {
  const result = classifyAttack({ parsed: parseTap('1..1\nnot ok 1 - CTL-02 positive control\n'), expected: 'BASE-08', controlPrefix: 'CTL-' });
  assert.equal(result.class, 'INVALID');
  assert.equal(result.reason, 'control assertion flipped under mutant: CTL-02 positive control');
});

test('D1 TAP parser accepts CRLF and leading spaces', () => {
  const parsed = parseTap('  ok 1 - BASE-02 safe\r\n  not ok 2 - BASE-04 leaked\r\n  1..2\r\n');
  assert.deepEqual([...parsed], [
    { ok: true, n: 1, name: 'BASE-02 safe' },
    { ok: false, n: 2, name: 'BASE-04 leaked' },
  ]);
  assert.equal(parsed.planCount, 2);
  assert.equal(parsed.planLine, '1..2');
  assert.equal(parsed.planLineCount, 1);
});

test('D1 empty output is not green and classifies attack as INVALID', () => {
  const parsed = parseTap('');
  assert.equal(restoredGreen({ parsed, status: 0, baselineCount: 0 }), false);
  assert.equal(classifyAttack({ parsed, expected: 'BASE-02', controlPrefix: 'CTL-' }).class, 'INVALID');
});

test('D1 restored run requires matching count, all ok, and successful status', () => {
  const green = parseTap('ok 1 - BASE-02 safe\nok 2 - BASE-04 safe\n1..2\n');
  assert.equal(restoredGreen({ parsed: green, status: 0, baselineCount: 2 }), true);
  assert.equal(restoredGreen({ parsed: green, status: 0, baselineCount: 3 }), false);
  assert.equal(restoredGreen({ parsed: parseTap('ok 1 - BASE-02 safe\nnot ok 2 - BASE-04 leaked\n1..2\n'), status: 0, baselineCount: 2 }), false);
  assert.equal(restoredGreen({ parsed: green, status: 1, baselineCount: 2 }), false);
});

test('D1 snapshot match checks policy and function strings', () => {
  assert.equal(snapshotsMatch('policy', 'policy', 'function', 'changed function'), false);
  assert.equal(snapshotsMatch('policy', 'changed policy', 'function', 'function'), false);
  assert.equal(snapshotsMatch('policy', 'policy', 'function', 'function'), true);
});

test('D1 ID appearing only inside an assertion name does not count as flipped', () => {
  const parsed = parseTap('1..1\nnot ok 1 - other prefix BASE-02 appears only in the middle\n');
  assert.deepEqual(flippedIds(parsed, ['BASE-02']), { 'BASE-02': false });
  assert.equal(classifyAttack({ parsed, expected: 'BASE-02', controlPrefix: 'CTL-' }).class, 'SURVIVED');
});

test('D2 green baseline derives a positive assertion count', () => {
  assert.deepEqual(checkBaseline({ parsed: parseTap('ok 1 - BASE-02 safe\n1..1\n'), status: 0 }), {
    green: true, baselineCount: 1, reason: null,
  });
});

test('D2 baseline with one not ok assertion is not green', () => {
  assert.equal(checkBaseline({ parsed: parseTap('not ok 1 - BASE-02 leaked\n1..1\n'), status: 0 }).green, false);
});

test('D2 baseline count mismatch with plan is not green', () => {
  assert.equal(checkBaseline({ parsed: parseTap('ok 1 - BASE-02 safe\n1..2\n'), status: 0 }).green, false);
});

test('D2 baseline with zero assertions is not green', () => {
  assert.equal(checkBaseline({ parsed: parseTap('1..0\n'), status: 0 }).green, false);
});

test('Card O malformed TAP fails closed across checkBaseline, classifyAttack, and restoredGreen', () => {
  const badCases = [
    'not ok 1 - BASE-02 leaked\n',
    '1..1\nnot ok 1 - BASE-02 leaked\nBail out! aborted\n',
    '1..2\nnot ok 1 - BASE-02 leaked\nnot ok 3 - BASE-04 leaked\n',
    '1..1\nok 1 - BASE-02 ok # SKIP skipped\n',
    '1..1\nnot ok 1 - BASE-02 leaked # TODO pending\n',
  ];
  for (const raw of badCases) {
    const parsed = parseTap(raw);
    assert.equal(checkBaseline({ parsed, status: 0 }).green, false);
    assert.equal(classifyAttack({ parsed, expected: 'BASE-02', controlPrefix: 'CTL-' }).class, 'INVALID');
    assert.equal(restoredGreen({ parsed, status: 0, baselineCount: parsed.length }), false);
  }
  const twoPlans = parseTap('1..1\nok 1 - BASE-02 safe\n1..1\n');
  assert.equal(restoredGreen({ parsed: twoPlans, status: 0, baselineCount: 1 }), false);
});

