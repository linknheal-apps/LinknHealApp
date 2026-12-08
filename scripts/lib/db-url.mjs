const BLOCKED_PG_ENV = [
  'PGHOST',
  'PGHOSTADDR',
  'PGSERVICE',
  'PGSERVICEFILE',
  'PGPASSFILE',
  'PGSYSCONFDIR',
  'PGOPTIONS',
];

export function validateDbUrl(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return { ok: false, reason: 'database URL is empty or invalid' };
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, reason: 'database URL is invalid' };
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    return { ok: false, reason: 'database URL protocol is not allowed' };
  }

  const hostname = parsed.hostname.replace(/^\[/, '').replace(/\]$/, '').toLowerCase();
  if (parsed.host.includes(',') || !['127.0.0.1', 'localhost', '::1'].includes(hostname)) {
    return { ok: false, reason: 'database host is not plain loopback' };
  }

  if (parsed.search !== '') {
    return { ok: false, reason: 'database URL query parameters are not allowed' };
  }

  const authority = value.match(/^[A-Za-z][A-Za-z\d+.-]*:\/\/([^/?#]*)/)?.[1] ?? '';
  const hostPort = authority.slice(authority.lastIndexOf('@') + 1);
  let portPresent = false;
  let rawPort = '';
  if (hostPort.startsWith('[')) {
    const closingBracket = hostPort.indexOf(']');
    const suffix = hostPort.slice(closingBracket + 1);
    if (suffix.startsWith(':')) {
      portPresent = true;
      rawPort = suffix.slice(1);
    }
  } else {
    const colon = hostPort.lastIndexOf(':');
    if (colon >= 0) {
      portPresent = true;
      rawPort = hostPort.slice(colon + 1);
    }
  }
  if ((portPresent && !/^\d+$/.test(rawPort)) || (parsed.port !== '' && !/^\d+$/.test(parsed.port))) {
    return { ok: false, reason: 'database URL port is invalid' };
  }

  const database = parsed.pathname.replace(/^\//, '');
  if (!database) {
    return { ok: false, reason: 'database name is required' };
  }

  const sanitized = new URL(parsed.href);
  sanitized.protocol = 'postgresql:';
  sanitized.hostname = hostname.includes(':') ? `[${hostname}]` : hostname;
  sanitized.search = '';
  sanitized.hash = '';

  return {
    ok: true,
    parts: {
      hostname,
      port: parsed.port,
      username: parsed.username,
      password: parsed.password,
      database,
      connectionString: sanitized.href,
    },
  };
}

export function buildSafeChildEnv(env = process.env) {
  const childEnv = { ...env };
  for (const name of BLOCKED_PG_ENV) delete childEnv[name];
  return childEnv;
}
