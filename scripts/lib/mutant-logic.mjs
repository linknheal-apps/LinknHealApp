export function parseTap(raw) {
  const assertions = [];
  let planCount = null;
  let planLine = null;
  for (const line of String(raw ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    const plan = trimmed.match(/^1\.\.(\d+)$/);
    if (plan) {
      planCount = Number(plan[1]);
      planLine = trimmed;
      continue;
    }
    const assertion = trimmed.match(/^(not )?ok\s+(\d+)(?:\s+-\s*(.*))?$/);
    if (assertion) {
      assertions.push({ ok: !assertion[1], n: Number(assertion[2]), name: assertion[3] ?? '' });
    }
  }
  assertions.planCount = planCount;
  assertions.planLine = planLine;
  return assertions;
}

export function flippedIds(parsed, expectedIds) {
  return Object.fromEntries(expectedIds.map((id) => [
    id,
    parsed.some((assertion) => !assertion.ok && assertion.name.startsWith(id)),
  ]));
}

export function classifyAttack({ parsed, expected, controlPrefix }) {
  const expectedIds = Array.isArray(expected) ? expected : [expected];
  const control = parsed.find((assertion) => !assertion.ok && assertion.name.startsWith(controlPrefix));
  const flippedNames = parsed
    .filter((assertion) => !assertion.ok && expectedIds.some((id) => assertion.name.startsWith(id)))
    .map((assertion) => assertion.name);
  const flipped = flippedNames.join('; ');
  if (control) {
    return { class: 'INVALID', flipped, reason: `control assertion flipped under mutant: ${control.name}` };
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

export function snapshotsMatch(beforePolicy, afterPolicy, beforeFn, afterFn) {
  return beforePolicy === afterPolicy && beforeFn === afterFn;
}
