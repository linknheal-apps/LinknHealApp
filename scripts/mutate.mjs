import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkBaseline, classifyAttack, parseTap, restoredGreen, snapshotsMatch } from './lib/mutant-logic.mjs';
import { buildSafeChildEnv, validateDbUrl } from './lib/db-url.mjs';
import { redactText } from './lib/safe-text.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAB_FILE = path.join(ROOT, 'supabase', 'tests', 'lab', '10_thin_slice.test.sql');
const MATRIX_FILE = path.join(ROOT, 'supabase', 'tests', 'lab', '20_base_matrix.test.sql');
const MUTANTS_DIR = path.join(ROOT, 'scripts', 'lab-mutants');
const DEFAULT_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
let DB_URL;
const OUT_DIR = path.join(ROOT, 'evidence', 'latest');
const SNAP_DIR = path.join(OUT_DIR, 'mutant-snapshots');
let redactionCount = 0;
let jsonRedactions = 0;

process.on('exit', () => {
  try {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, 'redactions-mutate.txt'), `${redactionCount + jsonRedactions}\n`, 'utf8');
  } catch {
    // Best-effort sidecar write on exit.
  }
});

function psql(args, input) {
  return spawnSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-d', DB_URL, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    input,
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
    env: buildSafeChildEnv(),
  });
}

function query(sql) {
  const result = psql(['-c', sql]);
  if (result.error || result.status !== 0) throw new Error(result.stderr || result.error?.message || `psql exited ${result.status}`);
  return result.stdout.trim();
}

function runTest(testFile = LAB_FILE) {
  const result = psql(['-f', testFile]);
  return { output: `${result.stdout ?? ''}${result.stderr ?? ''}`, status: result.status, error: result.error };
}

function policySnapshot() {
  return query(`select coalesce(json_agg(json_build_object(
    'name', p.polname, 'command', p.polcmd, 'permissive', p.polpermissive,
    'roles', p.polroles, 'using', pg_get_expr(p.polqual, p.polrelid),
    'check', pg_get_expr(p.polwithcheck, p.polrelid)
  ) order by p.polname)::text, '[]') from pg_policy p
  where p.polrelid = 'public.entries'::regclass`);
}

function functionSnapshot() {
  return query("select pg_get_functiondef('public.share_entry(uuid,uuid)'::regprocedure)");
}

function applyFile(file) {
  const result = psql(['-f', file]);
  if (result.error || result.status !== 0) throw new Error(result.stderr || result.error?.message || `psql exited ${result.status}`);
}

function restoreFunction(definition) {
  const result = psql([], `${definition}\n`);
  if (result.error || result.status !== 0) throw new Error(result.stderr || result.error?.message || `psql exited ${result.status}`);
}

function save(name, content) {
  const result = redactText(String(content), DB_URL);
  redactionCount += result.redactions;
  fs.writeFileSync(path.join(SNAP_DIR, name), `${result.text}\n`, 'utf8');
}

function record(rows) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const result = redactText(JSON.stringify({ mutations: rows }, null, 2), DB_URL);
  jsonRedactions = result.redactions;
  fs.writeFileSync(path.join(OUT_DIR, 'mutations.json'), `${result.text}\n`, 'utf8');
}

function restorePolicy(snapshot) {
  const policies = JSON.parse(snapshot);
  const own = policies.find((policy) => policy.name === 'entries_select_own');
  if (!own?.using) throw new Error('entries_select_own policy missing from original snapshot');
  const result = psql(['-c', `alter policy entries_select_own on public.entries using (${own.using})`]);
  if (result.error || result.status !== 0) throw new Error(result.stderr || result.error?.message || `psql exited ${result.status}`);
}

function executeMutant({ id, apply, expected, baselineCount, testFile = LAB_FILE, positiveControlNames = [] }) {
  const rows = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'mutations.json'), 'utf8')).mutations;
  let before;
  let beforeFunction;
  let after;
  let mutantAttempted = false;
  let className = 'INVALID';
  let flipped = '';
  let reason = null;
  try {
    before = policySnapshot();
    beforeFunction = functionSnapshot();
    save(`${id}-before-pg_policy.json`, before);
    save(`${id}-before-share_entry.sql`, beforeFunction);
    mutantAttempted = true;
    applyFile(apply);
    after = policySnapshot();
    const afterFunction = functionSnapshot();
    save(`${id}-after-pg_policy.json`, after);
    save(`${id}-after-share_entry.sql`, afterFunction);
    const changed = !snapshotsMatch(before, after, beforeFunction, afterFunction);
    if (!changed) reason = 'snapshot unchanged; mutant did not apply';
    else {
      const attacked = runTest(testFile);
      save(`${id}-attack.tap`, attacked.output);
      if (attacked.error || attacked.status !== 0) reason = `attack setup/error: ${attacked.error?.message ?? `psql exit ${attacked.status}`}`;
      else {
        const verdict = classifyAttack({
          parsed: parseTap(attacked.output),
          expected,
          controlPrefix: 'CTL-',
          positiveControlNames,
        });
        className = verdict.class;
        flipped = verdict.flipped;
        reason = verdict.reason;
      }
    }
  } catch (error) {
    reason = `setup error: ${error.message}`;
  } finally {
    if (mutantAttempted) {
      try {
        const currentPolicy = policySnapshot();
        const currentFunction = functionSnapshot();
        if (before !== currentPolicy) restorePolicy(before);
        if (beforeFunction !== currentFunction) restoreFunction(beforeFunction);
        const restoredPolicy = policySnapshot();
        const restoredFunction = functionSnapshot();
        if (!snapshotsMatch(before, restoredPolicy, beforeFunction, restoredFunction)) {
          className = 'DIRTY';
          reason = 'snapshot after restore differs from before';
        }
      } catch (error) {
        className = 'DIRTY';
        reason = `restore failed: ${error.message}`;
      }
      if (className !== 'DIRTY') {
        try {
          const restored = runTest(testFile);
          save(`${id}-restored.tap`, restored.output);
          if (!restoredGreen({ parsed: parseTap(restored.output), status: restored.status, baselineCount })) {
            className = 'DIRTY';
            reason = `restored run was not green (psql exit ${restored.status})`;
          }
        } catch (error) {
          className = 'DIRTY';
          reason = `restored run failed: ${error.message}`;
        }
      }
    }
  }
  const row = { id, class: className, flipped };
  if (reason) row.reason = reason;
  rows.push(row);
  record(rows);
  process.stdout.write(`${id}: ${className}${flipped ? ` (${flipped})` : ''}${reason ? ` - ${reason}` : ''}\n`);
  if (className === 'DIRTY') process.exitCode = 5;
  else if (className !== 'KILLED') process.exitCode = 1;
}

function main() {
  const validation = validateDbUrl(process.env.LAB_DB_URL || DEFAULT_DB_URL);
  if (!validation.ok) {
    process.stderr.write('REFUSED: non-local database\n');
    process.exitCode = 4;
    return;
  }
  DB_URL = validation.parts.connectionString;
  fs.mkdirSync(SNAP_DIR, { recursive: true });
  record([]);
  const baseline = runTest();
  save('unmutated-before.tap', baseline.output);
  const parsedBaseline = parseTap(baseline.output);
  const checkedBaseline = checkBaseline({ parsed: parsedBaseline, status: baseline.status });
  if (!checkedBaseline.green) {
    record([{ id: 'BASELINE', class: 'INVALID', flipped: '', reason: checkedBaseline.reason }]);
    process.stderr.write(`BASELINE: not green - ${checkedBaseline.reason}\n`);
    process.exitCode = 1;
    return;
  }
  executeMutant({ id: 'MUT-01', apply: path.join(MUTANTS_DIR, 'MUT-01_entries_policy_true.sql'), expected: ['BASE-02', 'BASE-04'], baselineCount: checkedBaseline.baselineCount });
  if (process.exitCode === 5) return;
  executeMutant({ id: 'MUT-02', apply: path.join(MUTANTS_DIR, 'MUT-02_share_entry_no_owner_check.sql'), expected: 'BASE-08', baselineCount: checkedBaseline.baselineCount });
  if (process.exitCode === 5) return;

  const matrixBaseline = runTest(MATRIX_FILE);
  save('MUT-03-unmutated-before.tap', matrixBaseline.output);
  const checkedMatrixBaseline = checkBaseline({ parsed: parseTap(matrixBaseline.output), status: matrixBaseline.status });
  if (!checkedMatrixBaseline.green) {
    const rows = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'mutations.json'), 'utf8')).mutations;
    const reason = `matrix baseline not green: ${checkedMatrixBaseline.reason}`;
    rows.push({ id: 'MUT-03', class: 'INVALID', flipped: '', reason });
    record(rows);
    process.stdout.write(`MUT-03: INVALID - ${reason}\n`);
    process.exitCode = 1;
    return;
  }

  executeMutant({
    id: 'MUT-03',
    apply: path.join(MUTANTS_DIR, 'MUT-03_share_entry_no_link_check.sql'),
    expected: 'BASE-09',
    baselineCount: checkedMatrixBaseline.baselineCount,
    testFile: MATRIX_FILE,
    positiveControlNames: ['BASE-09 C shares with linked D'],
  });
}

main();
