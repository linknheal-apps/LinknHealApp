import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanAndQuarantine, scanEvidenceDir } from './scan-evidence.mjs';
import { evaluateOrderIndependence, policyHash } from './order-independence.mjs';
import { buildSafeChildEnv, validateDbUrl } from './lib/db-url.mjs';
import { parseTap } from './lib/tap.mjs';
import { safeText, redactText } from './lib/safe-text.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAB_DIR = path.join(ROOT, 'supabase', 'tests', 'lab');
const EXPECTED_IDS = ['CTL-01', 'CTL-02', 'CTL-03', 'BASE-02', 'BASE-04', 'BASE-08', 'SUR-16', 'SUR-17'];
const DEFAULT_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
let evidenceRedactions = 0;
let orderRedactions = 0;
let runEvidenceDir = null;
let publishedLatest = false;
function persistText(value, dbUrl) { const r = redactText(value, dbUrl); evidenceRedactions += r.redactions; return r.text; }

function outputLine(message) {
  process.stdout.write(`${message}\n`);
}

function outputSur16Unavailable(reason) {
  outputLine(`SUR-16 ORDER: unavailable | unavailable`);
  outputLine(`SUR-16 PARITY: 0 IDs compared, 0 differ`);
  outputLine(`SUR-16 POLICY-HASH: before=unavailable normal=unavailable reversed=unavailable`);
  outputLine(`SUR-16 CONTROL: NOT detected`);
  outputLine(`SUR-16 FAIL: ${reason}`);
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: options.timeout ?? 30_000,
    env: options.env ?? process.env,
    maxBuffer: 8 * 1024 * 1024,
  });
}

function parseArgs(args) {
  let lintOnly = false;
  let lintDir = LAB_DIR;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--lint-only') lintOnly = true;
    else if (args[i] === '--lint-dir' && args[i + 1]) lintDir = path.resolve(args[++i]);
    else throw new Error(`Unknown or incomplete argument: ${args[i]}`);
  }
  return { lintOnly, lintDir };
}

function sqlFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => path.join(directory, name));
}

function lint(directory) {
  const files = sqlFiles(directory);
  const failures = [];
  const forbidden = /\b(pass\s*\(|ok\s*\(\s*true\b|skip\s*\(|todo\s*\(|todo_skip\s*\()/i;
  const plan = /\bselect\s+plan\s*\(\s*(\d+)\s*\)/i;
  const authenticate = /tests\s*\.\s*authenticate\s*\(/i;

  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const label = path.relative(ROOT, file) || file;
    if (forbidden.test(source)) failures.push(`${label}: forbidden vacuity assertion`);
    const planned = source.match(plan);
    if (!planned || Number(planned[1]) < 1) failures.push(`${label}: missing select plan(N) with N >= 1`);
    if (!authenticate.test(source)) failures.push(`${label}: missing tests.authenticate(`);
  }

  if (failures.length) {
    for (const failure of failures) outputLine(`FAIL: ${failure}`);
    return { files, failures, ok: false };
  }
  outputLine(`LINT OK: ${files.length} SQL file(s)`);
  return { files, failures, ok: true };
}

function migrationHash() {
  const directory = path.join(ROOT, 'supabase', 'migrations');
  if (!fs.existsSync(directory)) return null;
  const hash = crypto.createHash('sha256');
  for (const name of fs.readdirSync(directory).sort()) {
    hash.update(name).update(fs.readFileSync(path.join(directory, name)));
  }
  return hash.digest('hex');
}

function gitValue(args, fallback) {
  const result = run('git', args);
  return result.status === 0 ? result.stdout.trim() : fallback;
}

function versions() {
  const node = process.version;
  const psqlResult = run('psql', ['--version'], { env: buildSafeChildEnv() });
  const psql = psqlResult.status === 0
    ? psqlResult.stdout.trim()
    : psqlResult.error?.code === 'ENOENT' ? 'unavailable' : safeText(psqlResult.stderr || psqlResult.error?.message, null);
  let supabase = 'not checked outside CI';
  if (process.env.CI === 'true') {
    const supabaseResult = run('supabase', ['--version']);
    supabase = supabaseResult.status === 0
      ? (supabaseResult.stdout || supabaseResult.stderr).trim()
      : supabaseResult.error?.code === 'ENOENT' ? 'unavailable' : safeText(supabaseResult.stderr || supabaseResult.error?.message, null);
  }
  return `node: ${node}\npsql: ${psql}\nsupabase: ${supabase}\n`;
}

function evidenceContext() {
  const runAt = new Date().toISOString();
  const stamp = runAt.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const gitSha = gitValue(['rev-parse', '--short', 'HEAD'], 'unknown');
  const evidenceDir = path.join(ROOT, 'evidence', `${stamp}-${gitSha}`);
  fs.mkdirSync(path.join(evidenceDir, 'tap'), { recursive: true });

  const status = gitValue(['status', '--short'], 'git status unavailable');
  const diffStat = gitValue(['diff', '--stat'], 'git diff unavailable');
  const dirty = status.length > 0;
  fs.writeFileSync(path.join(evidenceDir, 'versions.txt'), persistText(versions(), null), 'utf8');
  fs.writeFileSync(path.join(evidenceDir, 'git-status.txt'), persistText(`git status --short\n${status}\n\ngit diff --stat\n${diffStat}\n`, null), 'utf8');

  return { runAt, gitSha, evidenceDir, dirty };
}

function scanAndUpdateDir(dir) {
  const finalScan = scanAndQuarantine(dir);
  if (finalScan.ok) return;

  const resultsPath = path.join(dir, 'results.json');
  if (fs.existsSync(resultsPath)) {
    const results = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
    const sur17 = results.tests.find((test) => test.id === 'SUR-17');
    if (sur17) sur17.status = 'fail';
    else results.tests.push({ id: 'SUR-17', status: 'fail' });
    results.verdict = 'FAIL';
    fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2) + '\n', 'utf8');
  }

  const summaryPath = path.join(dir, 'SUMMARY.md');
  if (fs.existsSync(summaryPath)) {
    const summary = fs.readFileSync(summaryPath, 'utf8');
    const revised = summary
      .replace(/^# Lab run: .*$/m, '# Lab run: FAIL')
      .replace(/^\| SUR-17 \|[^\n]*$/m, (row) => row.replace(/\| (?:pass|fail|incomplete) \|/, '| fail |'))
      .replace(/^Verdict: .*$/m, 'Verdict: FAIL');
    fs.writeFileSync(summaryPath, revised, 'utf8');
  }

  for (const file of finalScan.files) {
    for (const hit of file.hits) outputLine('SUR-17 HIT: ' + file.file + ':' + hit.line + ': ' + hit.label);
  }
  if (process.exitCode !== 4) process.exitCode = 1;
}

function rewriteSummaryRedactions(summaryPath, redactionsLine) {
  if (!fs.existsSync(summaryPath)) return;
  const summary = fs.readFileSync(summaryPath, 'utf8');
  const updated = /^Redactions: .*$/m.test(summary)
    ? summary.replace(/^Redactions: .*$/m, redactionsLine)
    : summary.replace(/^Verdict:/m, `${redactionsLine}\nVerdict:`);
  fs.writeFileSync(summaryPath, updated, 'utf8');
}

function writeEvidence(context, { verdict, tests, assertionCounts, publishLatest = true }) {
  const hash = migrationHash();
  const results = {
    tests,
    migrationHash: hash,
    verdict,
    runAt: context.runAt,
    gitSha: context.gitSha,
  };
  fs.writeFileSync(path.join(context.evidenceDir, 'results.json'), `${JSON.stringify(results, null, 2)}\n`, 'utf8');

  const rows = tests.length
    ? tests.map((test) => `| ${test.id} | ${test.status} | ${assertionCounts[test.id] ?? 0} |`).join('\n')
    : '| (none) | incomplete | 0 |';
  const summary = [
    `# Lab run: ${verdict}`,
    '',
    `Run at: ${context.runAt}`,
    `Git: ${context.gitSha}`,
    `Migration hash: ${hash ?? 'unavailable'}`,
    '',
    '| ID | Status | Assertions |',
    '|---|---|---:|',
    rows,
    '',
    'Redactions: 0 (lab 0, order 0, mutate n/a)',
    `Verdict: ${verdict}`,
    ...(context.dirty ? ['', 'DIRTY: git status was not clean at run start.'] : []),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(context.evidenceDir, 'SUMMARY.md'), summary, 'utf8');

  if (publishLatest && (verdict === 'PASS' || verdict === 'FAIL')) {
    const latest = path.join(ROOT, 'evidence', 'latest');
    fs.rmSync(latest, { recursive: true, force: true });
    fs.cpSync(context.evidenceDir, latest, { recursive: true });
    publishedLatest = true;
  }
  return context.evidenceDir;
}

function evidenceScanControl() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-sur17-control-'));
  try {
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const header = encode({ alg: 'none', typ: 'JWT' });
    const payload = encode({ role: 'anon' });
    const signature = Buffer.from('synthetic-control-signature').toString('base64url');
    const fakeToken = `${header}.${payload}.${signature}`;
    fs.writeFileSync(path.join(dir, 'control.txt'), `Authorization: Bearer ${fakeToken}\n`, 'utf8');
    return scanEvidenceDir(dir).hits.length > 0;
  } catch {
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function psqlPreflight(dbUrl) {
  const env = buildSafeChildEnv();
  const version = run('psql', ['--version'], { env });
  if (version.error || version.status !== 0) {
    return { ok: false, reason: version.error?.code === 'ENOENT' ? 'psql is unavailable' : safeText(version.stderr || version.error?.message, dbUrl) };
  }
  const query = run('psql', ['-X', '-tA', '-d', dbUrl, '-c', 'select 1'], { timeout: 10_000, env });
  if (query.error || query.status !== 0 || query.stdout.trim() !== '1') {
    const detail = safeText(query.stderr || query.error?.message || 'database query returned no result', dbUrl);
    return { ok: false, reason: detail || 'database preflight query failed' };
  }
  return { ok: true };
}

async function main() {
  evidenceRedactions = 0;
  orderRedactions = 0;
  runEvidenceDir = null;
  publishedLatest = false;
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    outputLine(`FAIL: ${safeText(error.message, null)}`);
    process.exitCode = 1;
    return;
  }

  const gate = run(process.execPath, [path.join(ROOT, 'scripts', 'control-gate.mjs')]);
  process.stdout.write(gate.stdout ?? '');
  process.stderr.write(gate.stderr ?? '');
  if (gate.error || gate.status !== 0) {
    outputLine('FAIL: control gate failed');
    process.exitCode = 1;
    return;
  }

  if (args.lintOnly) {
    const checked = lint(args.lintDir);
    process.exitCode = checked.ok ? 0 : 1;
    return;
  }

  const dbUrl = process.env.LAB_DB_URL || DEFAULT_DB_URL;
  const validation = validateDbUrl(dbUrl);
  if (!validation.ok) {
    outputLine('REFUSED: non-local database');
    process.exitCode = 4;
    return;
  }
  const safeDbUrl = validation.parts.connectionString;

  const preflight = psqlPreflight(safeDbUrl);
  const context = evidenceContext();
  runEvidenceDir = context.evidenceDir;
  if (!preflight.ok) {
    const verdict = 'INFRA_DOWN';
    writeEvidence(context, { verdict, tests: [{ id: 'SUR-16', status: 'fail' }], assertionCounts: {} });
    outputSur16Unavailable(`database unavailable: ${preflight.reason}`);
    outputLine(`${verdict}: ${preflight.reason}`);
    process.exitCode = 3;
    return;
  }

  const checked = lint(args.lintDir);
  if (!checked.ok) {
    writeEvidence(context, { verdict: 'FAIL', tests: [{ id: 'SUR-16', status: 'fail' }], assertionCounts: {} });
    outputSur16Unavailable('baseline SQL lint failed');
    process.exitCode = 1;
    return;
  }

  const testStatuses = new Map();
  const assertionCounts = {};
  let incomplete = false;
  const psql = async ({ file, sql }) => {
    const args = ['-X', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-d', safeDbUrl, ...(file ? ['-f', file] : ['-c', sql])];
    const result = run('psql', args, { timeout: 120_000, env: buildSafeChildEnv() });
    return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
  };
  const policySql = `select coalesce(json_agg(json_build_object('schema', n.nspname, 'table', c.relname, 'polname', p.polname, 'polcmd', p.polcmd, 'polpermissive', p.polpermissive, 'polroles', p.polroles, 'using', pg_get_expr(p.polqual, p.polrelid), 'check', pg_get_expr(p.polwithcheck, p.polrelid)) order by n.nspname, c.relname, p.polname)::text, '[]') from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace`;
  let beforeHash = null;
  try {
    const fingerprint = run('psql', ['-X', '-t', '-A', '-d', safeDbUrl, '-c', policySql], { timeout: 120_000, env: buildSafeChildEnv() });
    if (fingerprint.status === 0) beforeHash = policyHash(JSON.parse(fingerprint.stdout.trim() || '[]'));
  } catch { /* SUR-16 records the failed fingerprint below. */ }
  for (const file of checked.files) {
    const name = path.basename(file);
    const result = run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-d', safeDbUrl, '-f', file], { timeout: 120_000, env: buildSafeChildEnv() });
    const raw = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    fs.writeFileSync(path.join(context.evidenceDir, 'tap', `${name}.tap`), persistText(raw, safeDbUrl), 'utf8');
    const parsed = parseTap(raw, { exitCode: result.status, requireTestId: true });
    if (parsed.issues.length) {
      incomplete = true;
      for (const issue of parsed.issues) outputLine(`INCOMPLETE: ${name}: ${issue}`);
    }
    for (const assertion of parsed.assertions) {
      const id = assertion.name.match(/^[A-Z]{2,5}-\d{2}[a-z]?/)?.[0];
      if (!id) {
        incomplete = true;
        continue;
      }
      assertionCounts[id] = (assertionCounts[id] ?? 0) + 1;
      const current = testStatuses.get(id) ?? true;
      testStatuses.set(id, current && assertion.ok);
    }
  }

  for (const id of EXPECTED_IDS) {
    if (id === 'SUR-16' || id === 'SUR-17') continue;
    if (!testStatuses.has(id)) {
      incomplete = true;
      outputLine(`INCOMPLETE: missing expected ID ${id}`);
    }
  }

  const normalRows = [...testStatuses.entries()].map(([id, ok]) => ({ id, status: ok ? 'pass' : 'fail', count: assertionCounts[id] ?? 0 }));
  let orderResult;
  const baselineGreen = !incomplete && normalRows.every((row) => row.status === 'pass');
  if (baselineGreen && beforeHash) {
    fs.mkdirSync(path.join(context.evidenceDir, 'tap-reversed'), { recursive: true });
    orderResult = await evaluateOrderIndependence({ files: checked.files, normal: normalRows, beforeHash, dbUrl: safeDbUrl, isLocalHost: (value) => validateDbUrl(value).ok, psql, runDir: context.evidenceDir });
    orderRedactions = orderResult.redactions ?? 0;
  } else {
    const names = checked.files.map((file) => path.basename(file));
    orderResult = { ok: false, reasons: [!baselineGreen ? 'normal baseline is not green' : 'initial pg_policy fingerprint unavailable'], parity: { compared: 0, differences: [] }, files: names, reversedFiles: [...names].reverse(), beforeHash, afterNormalHash: null, afterReversedHash: null, control: { detected: false } };
    fs.mkdirSync(path.join(context.evidenceDir, 'tap-reversed'), { recursive: true });
    fs.writeFileSync(path.join(context.evidenceDir, 'order.txt'), `normal=${names.join(',')}\nreversed=${[...names].reverse().join(',')}\npolicy before=${beforeHash ?? 'unavailable'} normal=unavailable reversed=unavailable\ncontrol=not run (baseline/fingerprint prerequisite failed)\n`, 'utf8');
  }
  outputLine(`SUR-16 ORDER: ${orderResult.files.join(',')} | ${orderResult.reversedFiles.join(',')}`);
  outputLine(`SUR-16 PARITY: ${orderResult.parity.compared} IDs compared, ${orderResult.parity.differences.length} differ${orderResult.parity.differences.length ? ` (${orderResult.parity.differences.join(', ')})` : ''}`);
  const shortHash = (value) => value ? value.slice(0, 12) : 'unavailable';
  outputLine(`SUR-16 POLICY-HASH: before=${shortHash(orderResult.beforeHash)} normal=${shortHash(orderResult.afterNormalHash)} reversed=${shortHash(orderResult.afterReversedHash)}`);
  outputLine(`SUR-16 CONTROL: ${orderResult.control.detected ? 'detected' : 'NOT detected'}`);
  if (!orderResult.ok) for (const reason of orderResult.reasons) outputLine(`SUR-16 FAIL: ${reason}`);
  const tests = [...testStatuses.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, ok]) => ({ id, status: ok ? 'pass' : 'fail' }));
  tests.push({ id: 'SUR-16', status: orderResult.ok ? 'pass' : 'fail' });
  tests.sort((a, b) => a.id.localeCompare(b.id));
  assertionCounts['SUR-16'] = 0;
  const provisionalVerdict = tests.some((test) => test.status === 'fail') ? 'FAIL' : incomplete ? 'INCOMPLETE' : 'PASS';
  writeEvidence(context, { verdict: provisionalVerdict, tests, assertionCounts, publishLatest: false });

  let scanOk = evidenceScanControl();
  if (!scanOk) outputLine('SUR-17 FAIL: evidence scanner positive control was not detected');
  try {
    const scan = scanEvidenceDir(context.evidenceDir);
    if (scan.hits.length) {
      scanOk = false;
      for (const hit of scan.hits) outputLine(`SUR-17 HIT: ${hit.file}:${hit.line}: ${hit.label}`);
    }
  } catch (error) {
    scanOk = false;
    outputLine(`SUR-17 FAIL: evidence scan could not complete: ${safeText(error.message, dbUrl)}`);
  }
  tests.push({ id: 'SUR-17', status: scanOk ? 'pass' : 'fail' });
  const hasFailure = tests.some((test) => test.status === 'fail');
  const verdict = hasFailure ? 'FAIL' : incomplete ? 'INCOMPLETE' : 'PASS';
  const evidenceDir = writeEvidence(context, { verdict, tests, assertionCounts });
  outputLine(`${verdict}: evidence ${path.relative(ROOT, evidenceDir)}`);
  process.exitCode = verdict === 'PASS' ? 0 : verdict === 'FAIL' ? 1 : 2;
}

export function shouldSkipRoadmap(code) {
  return code === 4 || code === 5;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => {
    if (process.argv.includes('--lint-only')) return;
    if (process.exitCode === 4) return;
    const latest = path.join(ROOT, 'evidence', 'latest');
    let mutateRedactions = 'n/a';
    let skipRoadmap = false;
    if (process.exitCode === 0) {
      const mutations = run(process.execPath, [path.join(ROOT, 'scripts', 'mutate.mjs')], { timeout: 600_000 });
      const mutateOut = safeText(mutations.stdout ?? '', null);
      const mutateErr = safeText(mutations.stderr ?? '', null);
      if (mutateOut) process.stdout.write(`${mutateOut}\n`);
      if (mutateErr) process.stderr.write(`${mutateErr}\n`);
      if (mutations.error || mutations.status !== 0) process.exitCode = mutations.status ?? 1;
      skipRoadmap = shouldSkipRoadmap(process.exitCode);
      try {
        const rawCount = fs.readFileSync(path.join(latest, 'redactions-mutate.txt'), 'utf8').trim();
        if (/^\d+$/.test(rawCount)) {
          const parsed = Number(rawCount);
          if (Number.isSafeInteger(parsed) && parsed >= 0) mutateRedactions = parsed;
        }
      } catch {
        mutateRedactions = 'n/a';
      }
    }

    const scanDirs = [];
    if (runEvidenceDir && fs.existsSync(runEvidenceDir)) scanDirs.push(runEvidenceDir);
    if (publishedLatest) scanDirs.push(latest);
    for (const dir of scanDirs) {
      try {
        scanAndUpdateDir(dir);
      } catch {
        outputLine('SUR-17 FAIL: final evidence scan could not complete');
        if (process.exitCode !== 4) process.exitCode = 1;
      }
    }

    try {
      const totalRedactions = evidenceRedactions + orderRedactions + (typeof mutateRedactions === 'number' ? mutateRedactions : 0);
      const redactionsLine = `Redactions: ${totalRedactions} (lab ${evidenceRedactions}, order ${orderRedactions}, mutate ${mutateRedactions})`;
      if (runEvidenceDir) rewriteSummaryRedactions(path.join(runEvidenceDir, 'SUMMARY.md'), redactionsLine);
      if (publishedLatest) rewriteSummaryRedactions(path.join(latest, 'SUMMARY.md'), redactionsLine);
    } catch {
      // Never fail or change process.exitCode when updating summary redaction counts.
    }

    if (skipRoadmap) {
      outputLine(`ROADMAP SKIPPED: mutate exited ${process.exitCode}`);
    } else {
      const roadmap = run(process.execPath, [path.join(ROOT, 'scripts', 'lab-roadmap.mjs')]);
      process.stdout.write(roadmap.stdout ?? '');
      process.stderr.write(roadmap.stderr ?? '');
      if ((roadmap.error || roadmap.status !== 0) && process.exitCode === 0) process.exitCode = 1;
    }
  }).catch((error) => {
    outputLine(`FAIL: ${safeText(error.message, null)}`);
    process.exitCode = 1;
  });
}
