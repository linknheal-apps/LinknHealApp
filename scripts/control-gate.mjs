import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAB_DIR = path.join(ROOT, 'supabase', 'tests', 'lab');
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const SENTINEL_RE = /SENTINEL::[A-Z0-9]+::[A-Za-z0-9]+/g;
const PLAIN_INCLUDE_RE = /^\s*\\i(?:[ \t]|$)/m;

function fail(message) {
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
}

function readRequired(file, label) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new Error(`missing ${label}: ${file}`);
  }
  return fs.readFileSync(file, 'utf8');
}

function unique(values, label) {
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value)) throw new Error(`duplicate ${label}: ${value}`);
    seen.add(value);
  }
  return seen;
}

function main() {
  let manifestPath = path.join(ROOT, 'seed', 'manifest.json');
  for (let index = 2; index < process.argv.length; index += 1) {
    const flag = process.argv[index];
    const value = process.argv[index + 1];
    if (!value || flag !== '--manifest') throw new Error(`unknown or incomplete argument: ${flag}`);
    manifestPath = path.resolve(value);
    index += 1;
  }

  const manifestText = readRequired(manifestPath, 'manifest');
  const seedPath = path.join(LAB_DIR, 'cast.inc');
  const seedText = readRequired(seedPath, 'cast seed');
  if (!fs.existsSync(LAB_DIR) || !fs.statSync(LAB_DIR).isDirectory()) {
    throw new Error(`missing lab SQL directory: ${LAB_DIR}`);
  }
  const sqlFiles = fs.readdirSync(LAB_DIR).filter((name) => name.endsWith('.sql'));
  if (sqlFiles.length === 0) throw new Error(`no lab SQL test files found in ${LAB_DIR}`);
  for (const name of sqlFiles) {
    const file = path.join(LAB_DIR, name);
    if (PLAIN_INCLUDE_RE.test(readRequired(file, 'lab SQL test'))) {
      throw new Error(`plain \\i include is forbidden in ${path.relative(ROOT, file)}; use \\ir`);
    }
  }

  const manifest = JSON.parse(manifestText);
  if (!Array.isArray(manifest.accounts) || !Array.isArray(manifest.entries) ||
      !Array.isArray(manifest.sentinels) || !manifest.links ||
      !Array.isArray(manifest.links.partners) || !Array.isArray(manifest.links.therapists) ||
      !Array.isArray(manifest.deferred)) {
    throw new Error('manifest is missing required account, link, entry, sentinel, or deferred arrays');
  }

  const names = unique(manifest.accounts.map((account) => account.name), 'account name');
  const primaryIds = unique([
    ...manifest.accounts.map((account) => account.id),
    ...manifest.entries.map((entry) => entry.id),
  ].map((id) => String(id).toLowerCase()), 'manifest primary id');
  for (const account of manifest.accounts) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(account.id ?? '')) {
      throw new Error(`invalid account UUID for ${account.name}`);
    }
    if (!['client', 'therapist'].includes(account.role)) throw new Error(`invalid role for ${account.name}`);
    if (typeof account.email !== 'string' || !account.email.endsWith('@lab.invalid')) throw new Error(`invalid synthetic email for ${account.name}`);
  }
  for (const entry of manifest.entries) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entry.id ?? '')) {
      throw new Error(`invalid entry UUID: ${entry.id}`);
    }
    if (!names.has(entry.owner)) throw new Error(`entry owner is not an account: ${entry.owner}`);
  }
  for (const link of [...manifest.links.partners, ...manifest.links.therapists]) {
    const refs = link.partner !== undefined ? [link.client, link.partner] : [link.therapist, link.client];
    for (const name of refs) if (!names.has(name)) throw new Error(`link references unknown account: ${name}`);
    if (link.status !== 'active') throw new Error('seed manifest contains a non-active link');
  }
  unique(manifest.sentinels, 'manifest sentinel');
  const manifestSentinels = new Set(manifestText.match(SENTINEL_RE) ?? []);
  if (manifestSentinels.size !== manifest.sentinels.length ||
      manifest.sentinels.some((sentinel) => !manifestSentinels.has(sentinel))) {
    throw new Error('manifest sentinel array does not match sentinel strings in the manifest');
  }

  const seedIds = new Set((seedText.match(UUID_RE) ?? []).map((id) => id.toLowerCase()));
  const manifestIds = new Set((manifestText.match(UUID_RE) ?? []).map((id) => id.toLowerCase()));
  for (const id of manifestIds) if (!seedIds.has(id)) throw new Error(`manifest UUID missing from cast seed: ${id}`);
  for (const id of seedIds) if (!manifestIds.has(id)) throw new Error(`cast seed UUID missing from manifest: ${id}`);

  const seedSentinels = new Set(seedText.match(SENTINEL_RE) ?? []);
  for (const sentinel of manifest.sentinels) {
    if (!seedSentinels.has(sentinel)) throw new Error(`manifest sentinel missing from cast seed: ${sentinel}`);
  }
  for (const sentinel of seedSentinels) {
    if (!manifest.sentinels.includes(sentinel)) throw new Error(`cast seed sentinel missing from manifest: ${sentinel}`);
  }
  process.stdout.write(`CONTROL GATE PASS: ${manifest.accounts.length} accounts, ${manifest.entries.length} entries, ${seedIds.size} UUIDs, ${manifest.sentinels.length} sentinels\n`);
}

try {
  main();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
