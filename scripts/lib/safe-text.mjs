export function safeText(value, dbUrl) {
  let result = String(value ?? '');
  if (dbUrl) {
    result = result.split(dbUrl).join('<database-url-redacted>');
    try {
      const password = new URL(dbUrl).password;
      if (password) result = result.split(decodeURIComponent(password)).join('<redacted>');
    } catch {
      // The URL has already been rejected or will be reported as an infrastructure issue.
    }
  }
  return result.trim();
}

const JWT_RE = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?![A-Za-z0-9_-])/g;
const PLACEHOLDERS = new Set(['[REDACTED]', '<REDACTED>', '***']);
const REDACTION_MARKER = '[REDACTED]';
const MIN_STANDALONE_PASSWORD_LENGTH = 8;
const DEFAULT_LOCAL_PASSWORDS = new Set(['postgres']);

function redactLiteral(text, value) {
  if (!value) return { text, redactions: 0 };
  const parts = text.split(value);
  return { text: parts.join(REDACTION_MARKER), redactions: parts.length - 1 };
}

function redactContextValues(text, regex, minimumLength = 1) {
  let redactions = 0;
  const result = text.replace(regex, (match, prefix, rawValue) => {
    const quoted = rawValue.length >= 2 &&
      ((rawValue.startsWith('"') && rawValue.endsWith('"')) ||
       (rawValue.startsWith("'") && rawValue.endsWith("'")));
    const value = quoted ? rawValue.slice(1, -1) : rawValue;
    if (PLACEHOLDERS.has(value) || value.length < minimumLength) return match;
    redactions += 1;
    const replacement = quoted ? rawValue[0] + REDACTION_MARKER + rawValue[0] : REDACTION_MARKER;
    return prefix + replacement;
  });
  return { text: result, redactions };
}

export function redactText(value, databaseUrl) {
  let text = String(value ?? '');
  let redactions = 0;
  if (databaseUrl) {
    const urlResult = redactLiteral(text, databaseUrl);
    text = urlResult.text;
    redactions += urlResult.redactions;
    try {
      const password = decodeURIComponent(new URL(databaseUrl).password);
      if (password.length >= MIN_STANDALONE_PASSWORD_LENGTH && !DEFAULT_LOCAL_PASSWORDS.has(password)) {
        const passwordResult = redactLiteral(text, password);
        text = passwordResult.text;
        redactions += passwordResult.redactions;
      }
    } catch {
      // Invalid URLs have no password to redact.
    }
  }
  text = text.replace(JWT_RE, () => {
    redactions += 1;
    return '<jwt-redacted>';
  });
  for (const [regex, minimumLength] of [
    [/(authorization\s*:\s*bearer\s+)("[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi, 1],
    [/(refresh_token\b\s*[:=]\s*)("[^"\r\n]*"|'[^'\r\n]*'|[^\s,}&]+)/gi, 8],
    [/(apikey\s*:\s*)("[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi, 1],
  ]) {
    const result = redactContextValues(text, regex, minimumLength);
    text = result.text;
    redactions += result.redactions;
  }
  return { text, redactions };
}
