import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_TESTS_DIR = path.join(ROOT, 'supabase', 'tests');

const PLAN_RE = /\b(?:select|perform)\s+(?:\*\s+from\s+)?plan\s*\(\s*\d+\s*\)/i;
const ASSERTION_RE = new RegExp(
  '\\b(?:' +
    [
      'ok', 'is', 'isnt', 'cmp_ok', 'throws_ok', 'lives_ok',
      'matches', 'imatch', 'doesnt_match', 'doesnt_imatch',
      'alike', 'ialike', 'unalike', 'unialike',
      'isa_ok', 'is_strictly', 'isnt_strictly', 'is_empty',
      'results_eq', 'results_ne',
      'set_eq', 'set_ne', 'set_has', 'set_hasnt',
      'bag_eq', 'bag_ne', 'bag_has', 'bag_hasnt',
      'row_eq', 'performs_ok', 'performs_within',
      'has_schema', 'hasnt_schema', 'schemas_are',
      'has_table', 'hasnt_table', 'tables_are',
      'has_view', 'hasnt_view', 'views_are',
      'has_column', 'hasnt_column', 'columns_are',
      'col_is_null', 'col_not_null', 'col_type_is', 'col_has_default', 'col_default_is',
      'has_pk', 'hasnt_pk', 'has_fk', 'hasnt_fk',
      'has_index', 'hasnt_index', 'indexes_are',
      'has_trigger', 'hasnt_trigger', 'triggers_are',
      'has_function', 'hasnt_function', 'functions_are',
      'has_role', 'hasnt_role', 'roles_are',
      'has_policy', 'policies_are', 'policy_cmd_is', 'policy_roles_are',
      'fail',
    ].join('|') +
    ')\\s*\\(',
  'gi',
);

const VACUOUS_PATTERNS = [
  { name: 'pass(', regex: /\bpass\s*\(/gi },
  { name: 'ok(true', regex: /\bok\s*\(\s*true\b/gi },
  { name: 'skip', regex: /\bskip\s*\(/gi },
  { name: 'todo', regex: /\b(?:todo|todo_skip|todo_start)\s*\(/gi },
];

/**
 * Replace SQL line comments (`-- ...`) and block comments (`/* ... *\/`) with
 * spaces while preserving newlines so character offsets and line numbers stay exact.
 */
export function stripSqlComments(source) {
  let out = '';
  let i = 0;
  let inSingleQuote = false;
  let blockDepth = 0;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (blockDepth > 0) {
      if (ch === '/' && next === '*') {
        blockDepth += 1;
        out += '  ';
        i += 2;
      } else if (ch === '*' && next === '/') {
        blockDepth -= 1;
        out += '  ';
        i += 2;
      } else {
        out += ch === '\n' || ch === '\r' ? ch : ' ';
        i += 1;
      }
      continue;
    }

    if (inSingleQuote) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
      } else {
        if (ch === "'") inSingleQuote = false;
        i += 1;
      }
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '-' && next === '-') {
      while (i < source.length && source[i] !== '\n') {
        out += source[i] === '\r' ? '\r' : ' ';
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      blockDepth = 1;
      out += '  ';
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function collectSqlFiles(dir) {
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSqlFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.sql')) {
      results.push(full);
    }
  }
  return results;
}

function displayPath(filePath, baseDir) {
  const relToRoot = path.relative(ROOT, filePath);
  const chosen = relToRoot && !relToRoot.startsWith('..') ? relToRoot : path.relative(baseDir, filePath) || path.basename(filePath);
  return chosen.split(path.sep).join('/');
}

export function lintSqlSource(source, fileLabel) {
  const cleaned = stripSqlComments(source);
  const findings = [];

  for (const { name, regex } of VACUOUS_PATTERNS) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(cleaned)) !== null) {
      findings.push({
        file: fileLabel,
        line: lineNumberAt(cleaned, match.index),
        rule: name,
      });
    }
  }

  const planMatch = PLAN_RE.exec(cleaned);
  const assertions = cleaned.match(ASSERTION_RE) ?? [];
  if (!planMatch) {
    findings.push({
      file: fileLabel,
      line: 1,
      rule: 'no plan',
    });
  } else if (assertions.length === 0) {
    findings.push({
      file: fileLabel,
      line: lineNumberAt(cleaned, planMatch.index),
      rule: 'plan with zero assertions',
    });
  }

  findings.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
  return findings;
}

export function lintTestsDir(targetDir = DEFAULT_TESTS_DIR) {
  const resolved = path.resolve(targetDir);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`Tests directory missing or not a directory: ${targetDir}`);
  }

  const files = collectSqlFiles(resolved);
  if (files.length === 0) {
    throw new Error(`No .sql test files found in: ${targetDir}`);
  }

  const findings = [];
  for (const filePath of files) {
    const source = fs.readFileSync(filePath, 'utf8');
    const label = displayPath(filePath, resolved);
    findings.push(...lintSqlSource(source, label));
  }

  return { files, findings };
}

function main() {
  const targetDir = process.argv[2] ?? DEFAULT_TESTS_DIR;
  let result;
  try {
    result = lintTestsDir(targetDir);
  } catch (err) {
    process.stderr.write(`FAIL: ${err.message}\n`);
    process.exit(1);
  }

  if (result.findings.length > 0) {
    for (const f of result.findings) {
      process.stdout.write(`${f.file}:${f.line}: ${f.rule}\n`);
    }
    process.exit(1);
  }

  process.stdout.write(`LINT OK: ${result.files.length} SQL file(s), 0 findings\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
