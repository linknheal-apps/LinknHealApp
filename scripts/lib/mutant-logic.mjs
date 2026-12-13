import { parseTap as parseTapCore } from './tap.mjs';

export function parseTap(raw, options = {}) {
  const result = parseTapCore(raw, options);
  const assertions = result.assertions.map((item) => ({
    ok: item.ok,
    n: item.number,
    name: item.name,
  }));
  assertions.valid = result.valid;
  assertions.issues = result.issues;
  assertions.planned = result.planned;
  assertions.planCount = result.planned;
  assertions.planLine = result.planLineCount === 1 && result.planned !== null ? `1..${result.planned}` : null;
  assertions.planLineCount = result.planLineCount;
  assertions.bailedOut = result.bailedOut;
  return assertions;
}

export function flippedIds(parsed, expectedIds) {
  return Object.fromEntries(expectedIds.map((id) => [
    id,
    parsed.some((assertion) => !assertion.ok && assertion.name.startsWith(id)),
  ]));
}

export function classifyAttack({ parsed, expected, controlPrefix, positiveControlNames = [] }) {
  if (!parsed?.valid) {
    const reason = parsed?.issues?.length ? parsed.issues.join('; ') : 'invalid TAP output';
    return { class: 'INVALID', flipped: '', reason };
  }
  const expectedIds = Array.isArray(expected) ? expected : [expected];
  const control = parsed.find((assertion) => !assertion.ok && assertion.name.startsWith(controlPrefix));
  const flippedNames = parsed
    .filter((assertion) => !assertion.ok && expectedIds.some((id) => assertion.name.startsWith(id)))
    .map((assertion) => assertion.name);
  const flipped = flippedNames.join('; ');
  if (control) {
    return { class: 'INVALID', flipped, reason: `control assertion flipped under mutant: ${control.name}` };
  }
  const failedPositiveControl = positiveControlNames.find((name) => {
    const assertion = parsed.find((item) => item.name.startsWith(name));
    return !assertion?.ok;
  });
  if (failedPositiveControl) {
    return { class: 'INVALID', flipped, reason: `positive control missing or flipped under mutant: ${failedPositiveControl}` };
  }
  const results = flippedIds(parsed, expectedIds);
  const missing = expectedIds.filter((id) => !results[id]);
  if (missing.length === 0) return { class: 'KILLED', flipped, reason: null };
  return {
    class: 'SURVIVED',
    flipped,
    reason: `expected assertion${missing.length === 1 ? '' : 's'} did not flip: ${missing.join(', ')}`,
  };
}

export function restoredGreen({ parsed, status, baselineCount, planCount = parsed?.planCount }) {
  return status === 0
    && Boolean(parsed?.valid)
    && parsed.length === baselineCount
    && parsed.every((assertion) => assertion.ok)
    && planCount === baselineCount;
}

export function checkBaseline({ parsed, status, planCount = parsed?.planCount, planLineCount = parsed?.planLineCount }) {
  if (status !== 0) return { green: false, baselineCount: null, reason: `test exited with status ${status}` };
  if (!parsed?.valid) {
    return { green: false, baselineCount: null, reason: parsed?.issues?.join('; ') || 'invalid TAP output' };
  }
  if (parsed.length === 0) return { green: false, baselineCount: null, reason: 'no assertions found' };
  if (!parsed.every((assertion) => assertion.ok)) return { green: false, baselineCount: null, reason: 'one or more assertions failed' };
  if (planLineCount !== 1 || planCount !== parsed.length) {
    return { green: false, baselineCount: null, reason: 'plan count does not match assertion count' };
  }
  return { green: true, baselineCount: parsed.length, reason: null };
}

export function snapshotsMatch(beforePolicy, afterPolicy, beforeFn, afterFn) {
  return beforePolicy === afterPolicy && beforeFn === afterFn;
}
