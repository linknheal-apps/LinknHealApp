import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const JWT_RE = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?![A-Za-z0-9_-])/g;
// Exact redacted placeholders accepted for refresh-token and credential-header values.
const REDACTED_VALUES = new Set(['[REDACTED]', '<REDACTED>', '***']);

function collectFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...collectFiles(fullPath));
    else if (entry.isFile()) files.push(fullPath);
  }
  return files;
}

function unquote(value) {
  return value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ? value.slice(1, -1)
    : value;
}

function hasNonPlaceholderContextValue(line, regex, minLength = 1) {
  regex.lastIndex = 0;
  let match;
  while ((match = regex.exec(line)) !== null) {
    const value = unquote(match[1]);
    if (!REDACTED_VALUES.has(value) && value.length >= minLength) return true;
  }
  return false;
}

export function scanEvidenceContent(content, file) {
  const hits = [];
  const lines = content.split(/\r?\n/);
  const contexts = [
    { label: 'refresh_token', regex: /\brefresh_token\b\s*[:=]\s*("[^"\r\n]*"|'[^'\r\n]*'|[^\s,}&]+)/gi, minLength: 8 },
    { label: 'authorization_bearer', regex: /\bauthorization\s*:\s*bearer\s+("[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi },
    { label: 'apikey', regex: /\bapikey\s*:\s*("[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi },
  ];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    JWT_RE.lastIndex = 0;
    if (JWT_RE.test(line)) hits.push({ file, line: index + 1, label: 'jwt' });
    for (const context of contexts) {
      if (hasNonPlaceholderContextValue(line, context.regex, context.minLength)) {
        hits.push({ file, line: index + 1, label: context.label });
      }
    }
  }
  return hits;
}

export function scanEvidenceDir(targetDir) {
  if (!targetDir) throw new Error('Usage: node scripts/scan-evidence.mjs <dir>');
  const resolved = path.resolve(targetDir);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`Directory missing or not a directory: ${targetDir}`);
  }
  const files = collectFiles(resolved);
  if (files.length === 0) throw new Error('Evidence directory is empty');
  const hits = [];
  for (const filePath of files) {
    const label = path.relative(resolved, filePath).split(path.sep).join('/');
    hits.push(...scanEvidenceContent(fs.readFileSync(filePath, 'utf8'), label));
  }
  return { files, hits };
}

export function scanAndQuarantine(targetDir) {
  const result = scanEvidenceDir(targetDir);
  if (result.hits.length === 0) return { ok: true, hits: 0 };

  const resolved = path.resolve(targetDir);
  const byFile = new Map();
  for (const hit of result.hits) {
    if (!byFile.has(hit.file)) byFile.set(hit.file, []);
    byFile.get(hit.file).push({ line: hit.line, label: hit.label });
  }

  const files = [];
  for (const [relativeFile, fileHits] of byFile) {
    const original = path.join(resolved, relativeFile);
    const quarantine = `${original}.QUARANTINED.txt`;
    const safeHits = fileHits.map(({ line, label }) => ({ line, label }));
    const contents = safeHits.map(({ line, label }) => `${relativeFile}:${line}: ${label}`).join('\n') + '\n';
    fs.rmSync(original);
    fs.writeFileSync(quarantine, contents, 'utf8');
    files.push({ file: relativeFile, hits: safeHits });
  }

  return { ok: false, hits: result.hits.length, files };
}

function main() {
  let result;
  try {
    result = scanEvidenceDir(process.argv[2]);
  } catch (error) {
    process.stderr.write(`FAIL: ${error.message}\n`);
    process.exitCode = 1;
    return;
  }
  if (result.hits.length) {
    for (const hit of result.hits) process.stdout.write(`${hit.file}:${hit.line}: ${hit.label}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`SCAN OK: ${result.files.length} file(s), 0 hits\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
