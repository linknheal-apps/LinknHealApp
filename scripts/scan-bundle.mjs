import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const JWT_RE = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

const LITERAL_PATTERNS = [
  { name: 'SUPABASE_SERVICE_ROLE_KEY', regex: /SUPABASE_SERVICE_ROLE_KEY/ },
  { name: 'service_role', regex: /service_role/ },
  { name: 'SENTINEL::', regex: /SENTINEL::/ },
];

function collectFiles(dir) {
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function hasServiceRoleJwt(line) {
  JWT_RE.lastIndex = 0;
  let match;
  while ((match = JWT_RE.exec(line)) !== null) {
    const parts = match[0].split('.');
    if (parts.length !== 3 || !parts[1]) continue;
    try {
      const json = Buffer.from(parts[1], 'base64url').toString('utf8');
      const payload = JSON.parse(json);
      if (payload && typeof payload === 'object' && payload.role === 'service_role') {
        return true;
      }
    } catch {
      // Not a valid JSON JWT payload; ignore.
    }
  }
  return false;
}

function formatDisplayPath(filePath, resolvedDir, rawDirArg) {
  const relToDir = path.relative(resolvedDir, filePath);
  const joined = rawDirArg ? path.join(rawDirArg, relToDir) : relToDir;
  return joined.split(path.sep).join('/');
}

export function scanContent(content, fileLabel) {
  const hits = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i];
    const lineNum = i + 1;

    for (const { name, regex } of LITERAL_PATTERNS) {
      if (regex.test(lineText)) {
        hits.push({ file: fileLabel, line: lineNum, pattern: name });
      }
    }

    if (lineText.includes('eyJ') && hasServiceRoleJwt(lineText)) {
      hits.push({ file: fileLabel, line: lineNum, pattern: 'jwt_service_role' });
    }
  }
  return hits;
}

export function scanBundleDir(targetDir) {
  if (!targetDir) {
    throw new Error('Usage: node scripts/scan-bundle.mjs <dir>');
  }
  const resolved = path.resolve(targetDir);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`Directory missing or not a directory: ${targetDir}`);
  }

  const files = collectFiles(resolved);
  const hits = [];
  for (const filePath of files) {
    const content = fs.readFileSync(filePath, 'utf8');
    const label = formatDisplayPath(filePath, resolved, targetDir);
    hits.push(...scanContent(content, label));
  }
  return { files, hits };
}

function main() {
  const targetDir = process.argv[2];
  let result;
  try {
    result = scanBundleDir(targetDir);
  } catch (err) {
    process.stderr.write(`FAIL: ${err.message}\n`);
    process.exit(1);
  }

  if (result.hits.length > 0) {
    for (const hit of result.hits) {
      process.stdout.write(`${hit.file}:${hit.line}: ${hit.pattern}\n`);
    }
    process.exit(1);
  }

  process.stdout.write(`SCAN OK: ${result.files.length} file(s), 0 hits\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
