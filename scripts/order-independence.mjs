import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function reverseOrder(files) {
  return [...files].reverse();
}

export function policyHash(rows) {
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

export async function policyFingerprint(psql) {
  const result = await psql({ sql: `select coalesce(json_agg(json_build_object('schema', n.nspname, 'table', c.relname, 'polname', p.polname, 'polcmd', p.polcmd, 'polpermissive', p.polpermissive, 'polroles', p.polroles, 'using', pg_get_expr(p.polqual, p.polrelid), 'check', pg_get_expr(p.polwithcheck, p.polrelid)) order by n.nspname, c.relname, p.polname)::text, '[]') from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace` });
  if (result.status !== 0) throw new Error('pg_policy fingerprint query failed');
  return policyHash(JSON.parse(result.output.trim() || '[]'));
}

export function compareResults(normal, reversed) {
  const left = new Map(normal.map((row) => [row.id, row]));
  const right = new Map(reversed.map((row) => [row.id, row]));
  const ids = [...new Set([...left.keys(), ...right.keys()])].sort();
  const differences = ids.filter((id) => {
    const a = left.get(id);
    const b = right.get(id);
    return !a || !b || a.status !== b.status || a.count !== b.count;
  });
  return { compared: ids.length, differences };
}

function parseTap(raw, status) {
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const plan = lines.map((line) => line.match(/^1\.\.(\d+)$/)).filter(Boolean);
  const assertions = [];
  for (const line of lines) {
    const match = line.match(/^(not )?ok (\d+)(?: - (.*))?$/);
    if (match) assertions.push({ ok: !match[1], id: match[3]?.match(/^[A-Z]{2,5}-\d{2}[a-z]?/)?.[0] });
  }
  const valid = status === 0 && plan.length === 1 && Number(plan[0][1]) === assertions.length;
  return { assertions, valid };
}

export function controlDetected(ba, ab) {
  return ba === 'pass' && ab === 'fail';
}

export async function runControl({ psql, tmpRoot = os.tmpdir() }) {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'lab-sur16-'));
  const fileA = path.join(dir, 'a.sql');
  const fileB = path.join(dir, 'b.sql');
  const schema = `lab_scratch_${crypto.randomBytes(4).toString('hex')}`;
  const drop = `drop schema ${schema} cascade`;
  const marker = 'sur16-marker';
  const aSql = `begin; create schema ${schema}; create table ${schema}.marker (value text); insert into ${schema}.marker values ('${marker}'); commit;`;
  const bSql = `select '1..1'; select case when to_regclass('${schema}.marker') is null then 'ok 1 - SUR-16 scratch marker absent' else 'not ok 1 - SUR-16 scratch marker absent' end;`;
  let detected = false;
  let cleanupVerified = false;
  let ba = 'error';
  let ab = 'error';
  let ownsSchema = false;
  try {
    fs.writeFileSync(fileA, aSql, 'utf8');
    fs.writeFileSync(fileB, bSql, 'utf8');
    const precheck = await psql({ sql: `select (to_regnamespace('${schema}') is null)::text` });
    if (precheck.status !== 0 || precheck.output.trim() !== 'true') {
      return { detected: false, ba, ab, cleanupVerified: false };
    }
    const bFirst = await psql({ file: fileB });
    const bParsed = parseTap(bFirst.output ?? '', bFirst.status);
    ba = bParsed.valid && bParsed.assertions.length === 1 && bParsed.assertions[0].ok ? 'pass' : 'fail';
    const aResult = await psql({ file: fileA });
    if (aResult.status !== 0) throw new Error('scratch marker writer failed');
    ownsSchema = true;
    const bSecond = await psql({ file: fileB });
    const abParsed = parseTap(bSecond.output ?? '', bSecond.status);
    ab = abParsed.valid && abParsed.assertions.length === 1 && !abParsed.assertions[0].ok ? 'fail' : 'pass';
    detected = controlDetected(ba, ab);
  } catch {
    detected = false;
  } finally {
    if (ownsSchema) {
      try {
        const dropped = await psql({ sql: drop });
        const check = await psql({ sql: `select (to_regnamespace('${schema}') is null)::text` });
        cleanupVerified = dropped.status === 0 && check.status === 0 && check.output.trim() === 'true';
      } catch {
        cleanupVerified = false;
      }
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return { detected: detected && cleanupVerified, ba, ab, cleanupVerified };
}

export async function evaluateOrderIndependence({ files, normal, beforeHash, dbUrl, isLocalHost, psql, runDir }) {
  const reversedFiles = reverseOrder(files);
  const order = (list) => list.map((file) => path.basename(file));
  const reasons = [];
  let afterNormalHash = null;
  let afterReversedHash = null;
  let reverseRows = [];
  let reversedOk = true;
  let control = { detected: false, ba: 'not run', ab: 'not run', cleanupVerified: false };
  if (!isLocalHost(dbUrl)) {
    const reason = 'database URL is not local; scratch control refused';
    fs.writeFileSync(path.join(runDir, 'order.txt'), `${reason}\n`, 'utf8');
    return {
      ok: false,
      reasons: [reason],
      parity: { compared: 0, differences: [] },
      files: order(files),
      reversedFiles: order(reversedFiles),
      beforeHash,
      afterNormalHash: null,
      afterReversedHash: null,
      control: { detected: false },
    };
  }
  try {
    afterNormalHash = await policyFingerprint(psql);
    for (const file of reversedFiles) {
      const result = await psql({ file });
      const parsed = parseTap(result.output ?? '', result.status);
      if (!parsed.valid) reversedOk = false;
      fs.writeFileSync(path.join(runDir, 'tap-reversed', path.basename(file) + '.tap'), result.output ?? '', 'utf8');
      for (const assertion of parsed.assertions) {
        if (!assertion.id) { reversedOk = false; continue; }
        const prior = reverseRows.find((row) => row.id === assertion.id);
        if (prior) { prior.status = prior.status === 'pass' && assertion.ok ? 'pass' : 'fail'; prior.count += 1; }
        else reverseRows.push({ id: assertion.id, status: assertion.ok ? 'pass' : 'fail', count: 1 });
      }
    }
    afterReversedHash = await policyFingerprint(psql);
  } catch (error) {
    reasons.push(error.message);
  }
  const parity = compareResults(normal, reverseRows);
  if (!reversedOk) reasons.push('reversed SQL TAP run was incomplete or failed');
  if (parity.differences.length) reasons.push(`result parity differs for ${parity.differences.join(', ')}`);
  if (!beforeHash || beforeHash !== afterNormalHash || beforeHash !== afterReversedHash) reasons.push('pg_policy fingerprints differ');
  if (isLocalHost(dbUrl)) control = await runControl({ psql });
  if (!control.detected) reasons.push('scratch order-dependence control not detected or cleanup failed');
  fs.writeFileSync(path.join(runDir, 'order.txt'), `normal=${order(files).join(',')}\nreversed=${order(reversedFiles).join(',')}\npolicy before=${beforeHash ?? 'unavailable'} normal=${afterNormalHash ?? 'unavailable'} reversed=${afterReversedHash ?? 'unavailable'}\ncontrol B,A=${control.ba} A,B=${control.ab} cleanup=${control.cleanupVerified}\n`, 'utf8');
  return { ok: reasons.length === 0, reasons, parity, files: order(files), reversedFiles: order(reversedFiles), beforeHash, afterNormalHash, afterReversedHash, control };
}
