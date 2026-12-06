export function parseTap(raw) {
  const assertions = [];
  let planCount = null;
  let planLine = null;
  let planLineCount = 0;
  for (const line of String(raw ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    const plan = trimmed.match(/^1\.\.(\d+)$/);
    if (plan) {
      planCount = Number(plan[1]);
      planLine = trimmed;
      planLineCount += 1;
      continue;
    }
    const assertion = trimmed.match(/^(not )?ok\s+(\d+)(?:\s+-\s*(.*))?$/);
    if (assertion) {
      assertions.push({ ok: !assertion[1], n: Number(assertion[2]), name: assertion[3] ?? '' });
    }
  }
  assertions.planCount = planCount;
  assertions.planLine = planLine;
  assertions.planLineCount = planLineCount;
  return assertions;
}

export function flippedIds(parsed, expectedIds) {
  return Object.fromEntries(expectedIds.map((id) => [
    id,
    parsed.some((assertion) => !assertion.ok && assertion.name.startsWith(id)),
  ]));
}

export function classifyAttack({ parsed, expected, controlPrefix, positiveControlNames = [] }) {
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

export function restoredGreen({ parsed, status, baselineCount, planCount = parsed.planCount }) {
  return status === 0
    && parsed.length === baselineCount
    && parsed.every((assertion) => assertion.ok)
    && planCount === baselineCount;
}

export function checkBaseline({ parsed, status, planCount = parsed.planCount, planLineCount = parsed.planLineCount }) {
  if (status !== 0) return { green: false, baselineCount: null, reason: `test exited with status ${status}` };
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
