import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanBundleDir } from './scan-bundle.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'scan-bundle.mjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeFakeJwt(payload) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.fakesignature123`;
}

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 15_000,
  });
}

test('clean folder including .map and anon JWT passes with exit 0', () => {
  const dir = makeTempDir('scan-bundle-clean-');
  try {
    const assetsDir = path.join(dir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    const anonJwt = makeFakeJwt({ iss: 'supabase', role: 'anon', iat: 1 });
    fs.writeFileSync(path.join(dir, 'index.html'), '<html><body>ok</body></html>\n', 'utf8');
    fs.writeFileSync(path.join(assetsDir, 'app.js'), `const k = "${anonJwt}";\n`, 'utf8');
    fs.writeFileSync(path.join(assetsDir, 'app.js.map'), '{"version":3,"sources":["app.ts"]}\n', 'utf8');

    const { files, hits } = scanBundleDir(dir);
    assert.equal(files.length, 3);
    assert.deepEqual(hits, []);

    const cli = runCli([dir]);
    assert.equal(cli.status, 0);
    assert.match(cli.stdout, /SCAN OK: 3 file\(s\), 0 hits/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('planted secrets in JS and .map files are caught and secret values are never printed', () => {
  const dir = makeTempDir('scan-bundle-dirty-');
  try {
    const assetsDir = path.join(dir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    const serviceJwt = makeFakeJwt({ iss: 'supabase', role: 'service_role', iat: 1 });
    const secretSentinel = 'SENTINEL::C::super_private_diary';
    const secretEnvLine = 'const x = "SUPABASE_SERVICE_ROLE_KEY=super_secret_value_xyz";';

    fs.writeFileSync(
      path.join(assetsDir, 'bundle.js'),
      [
        'const ok = 1;',
        secretEnvLine,
        `const role = "service_role";`,
        `const marker = "${secretSentinel}";`,
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(assetsDir, 'bundle.js.map'),
      `{"version":3}\n{"sourcesContent":["const tok = \\"${serviceJwt}\\";"]}\n`,
      'utf8',
    );

    const { hits } = scanBundleDir(dir);
    assert.deepEqual(
      hits.map((h) => `${path.basename(h.file)}:${h.line}:${h.pattern}`),
      [
        'bundle.js:2:SUPABASE_SERVICE_ROLE_KEY',
        'bundle.js:3:service_role',
        'bundle.js:4:SENTINEL::',
        'bundle.js.map:2:jwt_service_role',
      ],
    );

    const cli = runCli([dir]);
    assert.notEqual(cli.status, 0);
    assert.match(cli.stdout, /bundle\.js:2: SUPABASE_SERVICE_ROLE_KEY/);
    assert.match(cli.stdout, /bundle\.js:3: service_role/);
    assert.match(cli.stdout, /bundle\.js:4: SENTINEL::/);
    assert.match(cli.stdout, /bundle\.js\.map:2: jwt_service_role/);

    // Verify no secret content is leaked in stdout or stderr.
    const combined = `${cli.stdout}${cli.stderr}`;
    assert.equal(combined.includes('super_secret_value_xyz'), false);
    assert.equal(combined.includes('super_private_diary'), false);
    assert.equal(combined.includes(serviceJwt), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing directory argument or nonexistent directory fails closed with non-zero exit', () => {
  const missing = path.join(os.tmpdir(), `scan-bundle-missing-${Date.now()}`);
  assert.throws(() => scanBundleDir(''), /Usage:/);
  assert.throws(() => scanBundleDir(missing), /missing or not a directory/i);

  const noArgCli = runCli([]);
  assert.notEqual(noArgCli.status, 0);
  assert.match(noArgCli.stderr, /FAIL:/);

  const missingCli = runCli([missing]);
  assert.notEqual(missingCli.status, 0);
  assert.match(missingCli.stderr, /FAIL:/);
});
