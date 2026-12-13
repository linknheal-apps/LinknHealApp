const PLAN_RE = /^1\.\.(\d+)$/;
const PLAN_PREFIX_RE = /^1\.\./;
const ASSERTION_PREFIX_RE = /^(?:not\s+)?ok\b/;
const ASSERTION_RE = /^(not )?ok\s+(\d+)(?:\s+-\s*(.*))?$/;
const BAIL_OUT_RE = /^\s*Bail out!/i;
const DIRECTIVE_RE = /#\s*(TODO|SKIP)\b/i;
const TEST_ID_RE = /^[A-Z]{2,5}-\d{2}/;

function invalidResult(issues, options = {}) {
  const allIssues = [...issues];
  if (options.exitCode !== undefined && options.exitCode !== 0) {
    allIssues.push(`command exited with code ${options.exitCode ?? 'unknown'}`);
  }
  return {
    valid: false,
    issues: allIssues,
    assertions: [],
    planned: null,
    planLineCount: 0,
    bailedOut: false,
  };
}

/**
 * Fail-closed TAP parser for pgTAP/psql output.
 * Accepts TAP output only when it has one plan line >= 1 (before or after assertions),
 * sequential 1..N numbering matching the plan, no Bail out!, no TODO/SKIP directives,
 * and no malformed assertion or plan lines.
 */
export function parseTap(raw, options = {}) {
  if (typeof raw !== 'string') {
    return invalidResult(['TAP output must be a string'], options);
  }
  if (raw.trim() === '') {
    return invalidResult(['TAP output is empty'], options);
  }

  const lines = raw.split(/\r?\n/);
  const assertions = [];
  let planLineCount = 0;
  let planned = null;
  let bailedOut = false;
  let assertionsSeen = 0;
  let sawPlanAfterAssertions = false;
  let planBetweenAssertions = false;
  let malformedAssertion = false;
  let malformedPlan = false;

  for (const line of lines) {
    if (BAIL_OUT_RE.test(line)) {
      bailedOut = true;
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) continue;

    const planMatch = trimmed.match(PLAN_RE);
    if (planMatch) {
      planLineCount += 1;
      planned = planLineCount === 1 ? Number(planMatch[1]) : null;
      if (assertionsSeen > 0) sawPlanAfterAssertions = true;
      continue;
    }

    if (PLAN_PREFIX_RE.test(trimmed)) {
      malformedPlan = true;
      continue;
    }

    if (!ASSERTION_PREFIX_RE.test(trimmed)) continue;

    assertionsSeen += 1;
    if (planLineCount >= 1 && sawPlanAfterAssertions) {
      planBetweenAssertions = true;
    }

    const match = trimmed.match(ASSERTION_RE);
    if (!match) {
      malformedAssertion = true;
      continue;
    }

    const rawName = match[3] ?? '';
    const directiveMatch = rawName.match(DIRECTIVE_RE);
    const directive = directiveMatch ? directiveMatch[1].toUpperCase() : null;
    const name = directiveMatch ? rawName.slice(0, directiveMatch.index).trim() : rawName;

    assertions.push({
      number: Number(match[2]),
      ok: !match[1],
      name,
      directive,
    });
  }

  const issues = [];
  if (bailedOut) issues.push('TAP output contains Bail out!');
  if (malformedAssertion) issues.push('malformed assertion line');
  if (malformedPlan) issues.push('malformed TAP plan line');
  if (assertions.some((item) => item.directive !== null)) {
    issues.push('TAP directive (TODO/SKIP) is not allowed');
  }
  if (planLineCount !== 1) {
    issues.push('expected exactly one TAP plan line');
  } else if (planned < 1) {
    issues.push('TAP plan must be at least 1');
  }
  if (planBetweenAssertions) {
    issues.push('TAP plan line cannot appear between assertions');
  }
  if (planLineCount === 1 && planned !== null && assertions.length !== planned) {
    issues.push('assertion count does not match the plan');
  }
  if (assertions.some((item, index) => item.number !== index + 1)) {
    issues.push('assertion numbers are not sequential');
  }
  if (options.requireTestId && assertions.some((item) => !TEST_ID_RE.test(item.name))) {
    issues.push('assertion description is missing a valid leading test ID');
  }
  if (options.exitCode !== undefined && options.exitCode !== 0) {
    issues.push(`command exited with code ${options.exitCode ?? 'unknown'}`);
  }

  return {
    valid: issues.length === 0,
    issues,
    assertions,
    planned,
    planLineCount,
    bailedOut,
  };
}
