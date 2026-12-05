import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_TESTS_DIR = path.join(ROOT, 'supabase', 'tests');

const PLAN_RE = /\b(?:select|perform)\s+(?:\*\s+from\s+)?plan\s*\(\s*(\d+)\s*\)/i;
const ASSERTION_NAMES = [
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
];
const ASSERTION_RE = new RegExp(`\\b(?:${ASSERTION_NAMES.join('|')})\\s*\\(`, 'gi');
const TOP_LEVEL_CALL_NAMES = [...ASSERTION_NAMES, 'pass', 'skip', 'todo', 'todo_skip', 'todo_start'];
const TOP_LEVEL_ASSERTION_LINE_RE = new RegExp(
  `^[ \\t]*select\\s+(?:${TOP_LEVEL_CALL_NAMES.join('|')})\\s*\\(`,
  'i',
);
const SET_RETURNING_SOURCE_RE = /\bfrom\s+unnest\s*\(|\bgenerate_series\s*\(/i;
const SAVEPOINT_RE = /^[ \t]*savepoint\s+([a-z_][a-z0-9_$]*)\b/i;
const ROLLBACK_TO_SAVEPOINT_RE = /^[ \t]*rollback\s+(?:(?:work|transaction)\s+)?to\s+(?:savepoint\s+)?([a-z_][a-z0-9_$]*)\b/i;
const RELEASE_SAVEPOINT_RE = /^[ \t]*release\s+(?:savepoint\s+)?([a-z_][a-z0-9_$]*)\b/i;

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

function maskSqlLiterals(cleaned) {
  let out = '';
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];

    if (ch === '$') {
      const tagMatch = cleaned.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (tagMatch) {
        const tag = tagMatch[0];
        out += ' '.repeat(tag.length);
        i += tag.length;
        const closeIdx = cleaned.indexOf(tag, i);
        const endIdx = closeIdx === -1 ? cleaned.length : closeIdx + tag.length;
        while (i < endIdx) {
          out += cleaned[i] === '\n' || cleaned[i] === '\r' ? cleaned[i] : ' ';
          i += 1;
        }
        continue;
      }
    }

    if (ch === "'") {
      const isEscape = i > 0 && (cleaned[i - 1] === 'e' || cleaned[i - 1] === 'E') &&
        (i === 1 || !/[A-Za-z0-9_$]/.test(cleaned[i - 2]));
      out += ' ';
      i += 1;
      while (i < cleaned.length) {
        const c = cleaned[i];
        if (isEscape && c === '\\' && i + 1 < cleaned.length) {
          out += ' ';
          out += cleaned[i + 1] === '\n' || cleaned[i + 1] === '\r' ? cleaned[i + 1] : ' ';
          i += 2;
          continue;
        }
        if (c === "'" && cleaned[i + 1] === "'") {
          out += '  ';
          i += 2;
          continue;
        }
        out += c === '\n' || c === '\r' ? c : ' ';
        i += 1;
        if (c === "'") break;
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function findAssertionsInRolledBackSavepoints(masked, fileLabel) {
  const findings = [];
  const lines = masked.split(/\r?\n/);
  const stack = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineText = lines[idx];
    const lineNum = idx + 1;

    const saveMatch = SAVEPOINT_RE.exec(lineText);
    if (saveMatch) {
      stack.push({ name: saveMatch[1].toLowerCase(), assertions: [] });
      continue;
    }

    const rollbackMatch = ROLLBACK_TO_SAVEPOINT_RE.exec(lineText);
    if (rollbackMatch) {
      const target = rollbackMatch[1].toLowerCase();
      let foundIdx = -1;
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        if (stack[s].name === target) {
          foundIdx = s;
          break;
        }
      }
      if (foundIdx !== -1) {
        for (let s = foundIdx; s < stack.length; s += 1) {
          for (const entry of stack[s].assertions) {
            if (!entry.reported) {
              entry.reported = true;
              findings.push({
                file: fileLabel,
                line: entry.line,
                rule: 'assertion inside rolled-back savepoint',
              });
            }
          }
        }
        stack.length = foundIdx + 1;
        stack[foundIdx].assertions = [];
      }
      continue;
    }

    const releaseMatch = RELEASE_SAVEPOINT_RE.exec(lineText);
    if (releaseMatch) {
      const target = releaseMatch[1].toLowerCase();
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        if (stack[s].name === target) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    if (stack.length > 0) {
      ASSERTION_RE.lastIndex = 0;
      while (ASSERTION_RE.exec(lineText) !== null) {
        const entry = { line: lineNum, reported: false };
        for (const frame of stack) {
          frame.assertions.push(entry);
        }
      }
    }
  }

  return findings;
}

function analyzeTopLevelAssertions(masked) {
  let counted = 0;
  let plainCounted = 0;
  let hasSetReturning = false;

  for (const stmt of masked.split(';')) {
    let stmtAssertions = 0;
    for (const line of stmt.split(/\r?\n/)) {
      if (TOP_LEVEL_ASSERTION_LINE_RE.test(line)) {
        stmtAssertions += 1;
      }
    }
    if (stmtAssertions > 0) {
      counted += stmtAssertions;
      if (SET_RETURNING_SOURCE_RE.test(stmt)) {
        hasSetReturning = true;
      } else {
        plainCounted += stmtAssertions;
      }
    }
  }

  return { counted, plainCounted, hasSetReturning };
}

export function lintSqlSource(source, fileLabel) {
  const cleaned = stripSqlComments(source);
  const masked = maskSqlLiterals(cleaned);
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

  findings.push(...findAssertionsInRolledBackSavepoints(masked, fileLabel));

  const planMatch = PLAN_RE.exec(masked);
  const assertions = masked.match(ASSERTION_RE) ?? [];
  if (!planMatch) {
    findings.push({
      file: fileLabel,
      line: 1,
      rule: 'no plan',
    });
  } else if (assertions.length === 0) {
    findings.push({
      file: fileLabel,
      line: lineNumberAt(masked, planMatch.index),
      rule: 'plan with zero assertions',
    });
  } else {
    const planned = Number(planMatch[1]);
    const { counted, plainCounted, hasSetReturning } = analyzeTopLevelAssertions(masked);
    if (hasSetReturning) {
      if (plainCounted > planned) {
        findings.push({
          file: fileLabel,
          line: lineNumberAt(masked, planMatch.index),
          rule: `plan mismatch (planned ${planned}, at least ${plainCounted} countable)`,
        });
      } else {
        findings.push({
          file: fileLabel,
          line: lineNumberAt(masked, planMatch.index),
          rule: 'plan not countable (set-returning assertion)',
          severity: 'WARN',
        });
      }
    } else if (planned !== counted) {
      findings.push({
        file: fileLabel,
        line: lineNumberAt(masked, planMatch.index),
        rule: `plan mismatch (planned ${planned}, counted ${counted})`,
      });
    }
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

  const errors = result.findings.filter((f) => f.severity !== 'WARN');
  const warns = result.findings.filter((f) => f.severity === 'WARN');
  const uncountableFiles = new Set(
    warns
      .filter((f) => f.rule === 'plan not countable (set-returning assertion)')
      .map((f) => f.file),
  ).size;

  for (const f of result.findings) {
    const prefix = f.severity === 'WARN' ? 'WARN ' : '';
    process.stdout.write(`${prefix}${f.file}:${f.line}: ${f.rule}\n`);
  }

  if (errors.length > 0) {
    if (uncountableFiles > 0) {
      process.stdout.write(`WARN: ${uncountableFiles} file(s) with uncountable plan\n`);
    }
    process.exit(1);
  }

  if (uncountableFiles > 0) {
    process.stdout.write(
      `LINT OK: ${result.files.length} SQL file(s), 0 errors, ${uncountableFiles} file(s) with uncountable plan\n`,
    );
    return;
  }

  process.stdout.write(`LINT OK: ${result.files.length} SQL file(s), 0 findings\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
