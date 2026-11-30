import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAB_FILE = path.join(ROOT, 'supabase', 'tests', 'lab', '10_thin_slice.test.sql');
const MUTANTS_DIR = path.join(ROOT, 'supabase', 'tests', 'lab', 'mutants');
const DEFAULT_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const DB_URL = process.env.LAB_DB_URL || DEFAULT_DB_URL;
const OUT_DIR = path.join(ROOT, 'evidence', 'latest');
const SNAP_DIR = path.join(OUT_DIR, 'mutant-snapshots');

function localHost(value) {
  try {
    return ['127.0.0.1', 'localhost', '::1'].includes(new URL(value).hostname.replace(/^\[|\]$/g, '').toLowerCase());
  } catch {
    return false;
  }
}

function psql(args, input) {
  return spawnSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-d', DB_URL, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    input,
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

function query(sql) {
  const result = psql(['-c', sql]);
  if (result.error || result.status !== 0) throw new Error(result.stderr || result.error?.message || `psql exited ${result.status}`);
  return result.stdout.trim();
}

function runTest() {
  const result = psql(['-f', LAB_FILE]);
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
  fs.writeFileSync(path.join(SNAP_DIR, name), `${content}\n`, 'utf8');
}

function assertionFlipped(raw, expected) {
  return raw.split(/\r?\n/).some((line) => {
    const match = line.trim().match(/^not ok \d+ - (.*)$/);
    return match && (Array.isArray(expected) ? expected : [expected]).some((prefix) => match[1].startsWith(prefix));
  });
}

function restoredRunIsGreen(raw, status) {
  const assertions = raw.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^(?:not )?ok \d+ - /.test(line));
  return status === 0 && assertions.length === 44 && assertions.every((line) => line.startsWith('ok '))
    && /^1\.\.44$/m.test(raw);
}

function record(rows) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'mutations.json'), `${JSON.stringify({ mutations: rows }, null, 2)}\n`, 'utf8');
}

function restorePolicy(snapshot) {
  const policies = JSON.parse(snapshot);
  const own = policies.find((policy) => policy.name === 'entries_select_own');
  if (!own?.using) throw new Error('entries_select_own policy missing from original snapshot');
  const result = psql(['-c', `alter policy entries_select_own on public.entries using (${own.using})`]);
  if (result.error || result.status !== 0) throw new Error(result.stderr || result.error?.message || `psql exited ${result.status}`);
}

function executeMutant({ id, apply, expected, includesFunction }) {
  const rows = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'mutations.json'), 'utf8')).mutations;
  let before;
  let beforeFunction;
  let after;
  let afterFunction;
  let mutantAttempted = false;
  let className = 'INVALID';
  let flipped = null;
  let reason = null;
  try {
    before = policySnapshot();
    if (includesFunction) beforeFunction = functionSnapshot();
    save(`${id}-before-pg_policy.json`, before);
    if (includesFunction) save(`${id}-before-share_entry.sql`, beforeFunction);
    mutantAttempted = true;
    applyFile(apply);
    after = policySnapshot();
    if (includesFunction) afterFunction = functionSnapshot();
    save(`${id}-after-pg_policy.json`, after);
    if (includesFunction) save(`${id}-after-share_entry.sql`, afterFunction);
    const changed = before !== after || (includesFunction && beforeFunction !== afterFunction);
    if (!changed) reason = 'snapshot unchanged; mutant did not apply';
    else {
      const attacked = runTest();
      save(`${id}-attack.tap`, attacked.output);
      if (attacked.error || attacked.status !== 0) reason = `attack setup/error: ${attacked.error?.message ?? `psql exit ${attacked.status}`}`;
      else if (assertionFlipped(attacked.output, expected)) {
        className = 'KILLED';
        const prefixes = Array.isArray(expected) ? expected : [expected];
        flipped = attacked.output.split(/\r?\n/).map((line) => line.trim()).find((line) => line.startsWith('not ok ') && prefixes.some((prefix) => line.includes(prefix)))?.replace(/^not ok \d+ - /, '') ?? null;
      } else {
        className = 'SURVIVED';
        reason = `expected named assertion ${expected} did not flip`;
      }
    }
  } catch (error) {
    reason = `setup error: ${error.message}`;
  } finally {
    if (mutantAttempted) {
      try {
        if (includesFunction && beforeFunction) restoreFunction(beforeFunction);
        if (id === 'MUT-01' && before) restorePolicy(before);
      } catch (error) {
        className = 'DIRTY';
        reason = `restore failed: ${error.message}`;
      }
      if (className !== 'DIRTY') {
        try {
          const restored = runTest();
          save(`${id}-restored.tap`, restored.output);
          if (!restoredRunIsGreen(restored.output, restored.status)) {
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
  const row = { id, class: className, flipped: className === 'KILLED' ? flipped : null };
  if (reason) row.reason = reason;
  rows.push(row);
  record(rows);
  process.stdout.write(`${id}: ${className}${flipped ? ` (${flipped})` : ''}${reason ? ` - ${reason}` : ''}\n`);
  if (className === 'DIRTY') process.exitCode = 5;
  else if (className !== 'KILLED') process.exitCode = 1;
}

function main() {
  if (!localHost(DB_URL)) {
    process.stderr.write('REFUSED: non-local database\n');
    process.exitCode = 4;
    return;
  }
  fs.mkdirSync(SNAP_DIR, { recursive: true });
  record([]);
  const baseline = runTest();
  save('unmutated-before.tap', baseline.output);
  if (!restoredRunIsGreen(baseline.output, baseline.status)) {
    record([{ id: 'BASELINE', class: 'INVALID', flipped: null, reason: `unmutated run not green (psql exit ${baseline.status})` }]);
    process.stderr.write(`BASELINE NOT GREEN: psql exit ${baseline.status}\n`);
    process.exitCode = 1;
    return;
  }
  executeMutant({ id: 'MUT-01', apply: path.join(MUTANTS_DIR, 'MUT-01_entries_policy_true.sql'), expected: ['BASE-02', 'BASE-04'], includesFunction: false });
  if (process.exitCode === 5) return;
  executeMutant({ id: 'MUT-02', apply: path.join(MUTANTS_DIR, 'MUT-02_share_entry_no_owner_check.sql'), expected: 'BASE-08', includesFunction: true });
}

main();
