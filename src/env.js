'use strict';

/**
 * Environment inspection.
 *
 * The dashboard has to prove that Liftoff injected the right variables without
 * ever showing their values — a bound DATABASE_URL contains the database
 * password, and this page is reachable on the public internet. Every value is
 * reported as presence + shape only (length, host, scheme), never content.
 */

/** Keys Liftoff injects from a POSTGRES resource binding. */
const POSTGRES_KEYS = {
  default: ['DATABASE_URL'],
  expanded: ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'],
};

/** Keys Liftoff injects from a REDIS resource binding. */
const REDIS_KEYS = {
  default: ['REDIS_URL'],
  expanded: ['REDIS_HOST', 'REDIS_PORT'],
};

/**
 * Keys Liftoff injects from a SPACES bucket binding. Liftoff injects bucket
 * identity only — the access keys are user-supplied vault variables, so the
 * bucket can be bound without Liftoff ever holding Spaces credentials.
 */
const SPACES_KEYS = {
  default: ['SPACES_BUCKET', 'SPACES_ENDPOINT', 'SPACES_REGION'],
  credentials: ['SPACES_ACCESS_KEY', 'SPACES_SECRET_KEY'],
};

/** Metadata Liftoff always injects, regardless of graph edges. */
const LIFTOFF_METADATA_KEYS = ['LIFTOFF_PROJECT', 'LIFTOFF_ENVIRONMENT'];

/**
 * Variables this testbench expects the operator to set by hand, to prove the
 * vault paths work. See README for where each one is configured.
 */
const VAULT_PROBE_KEYS = {
  environmentScoped: 'TESTBENCH_ENV_VAR',
  serviceScoped: 'TESTBENCH_SERVICE_VAR',
  secret: 'TESTBENCH_SECRET_VAR',
  build: 'TESTBENCH_BUILD_VAR',
};

/** Anything matching these is never rendered, only described. */
const SECRET_PATTERN = /(PASSWORD|SECRET|TOKEN|KEY|URL|URI|DSN|CREDENTIAL)/i;

/**
 * Describes a value without disclosing it. URLs are reduced to scheme + host so
 * a misrouted binding is still diagnosable ("points at localhost") without
 * exposing credentials embedded in the URL.
 */
function describe(key, value) {
  if (value === undefined) {
    return { present: false };
  }
  if (value === '') {
    return { present: true, empty: true, detail: 'set but empty' };
  }

  const base = { present: true, length: value.length };

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      return {
        ...base,
        detail: `${url.protocol}//${url.hostname}${url.port ? ':' + url.port : ''}`,
        hasCredentials: Boolean(url.username || url.password),
      };
    } catch {
      return { ...base, detail: 'malformed URL' };
    }
  }

  if (SECRET_PATTERN.test(key)) {
    return { ...base, detail: `${value.length} chars (hidden)` };
  }

  return { ...base, detail: value.length > 48 ? `${value.slice(0, 48)}…` : value };
}

/** Reports a named group of keys. */
function group(keys) {
  const out = {};
  for (const key of keys) {
    out[key] = describe(key, process.env[key]);
  }
  return out;
}

/**
 * Build-time variables are only present while the image is being built, so they
 * cannot be read from process.env at runtime. The Dockerfile captures them into
 * build-info.json; this reads that file back. A BUILD-scoped variable that never
 * reaches the builder shows up here as missing.
 */
function readBuildInfo() {
  try {
    // eslint-disable-next-line global-require
    const fs = require('fs');
    const raw = fs.readFileSync('/app/build-info.json', 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * A service link injects the source service's internal URL under an operator-
 * chosen variable name, so it cannot be probed by a fixed key. Anything that
 * looks like an internal App Platform address and is not one of the known
 * bindings is reported as a candidate link.
 */
function detectServiceLinks() {
  const known = new Set([
    ...POSTGRES_KEYS.default,
    ...POSTGRES_KEYS.expanded,
    ...REDIS_KEYS.default,
    ...REDIS_KEYS.expanded,
    ...SPACES_KEYS.default,
    ...SPACES_KEYS.credentials,
  ]);

  const links = [];
  for (const [key, value] of Object.entries(process.env)) {
    if (known.has(key) || typeof value !== 'string') continue;
    if (!/^https?:\/\//i.test(value)) continue;
    // App Platform internal addresses are unqualified hostnames or *.ondigitalocean.app
    if (/\.ondigitalocean\.app|:\d{2,5}$|^http:\/\/[a-z0-9-]+(\/|$)/i.test(value)) {
      links.push({ key, detail: describe(key, value).detail });
    }
  }
  return links;
}

function inventory() {
  const buildInfo = readBuildInfo();

  return {
    postgres: {
      default: group(POSTGRES_KEYS.default),
      expanded: group(POSTGRES_KEYS.expanded),
    },
    redis: {
      default: group(REDIS_KEYS.default),
      expanded: group(REDIS_KEYS.expanded),
    },
    spaces: {
      identity: group(SPACES_KEYS.default),
      credentials: group(SPACES_KEYS.credentials),
    },
    liftoffMetadata: group(LIFTOFF_METADATA_KEYS),
    vaultProbes: group(Object.values(VAULT_PROBE_KEYS)),
    serviceLinks: detectServiceLinks(),
    buildScope: buildInfo,
    totalEnvKeys: Object.keys(process.env).length,
  };
}

module.exports = {
  inventory,
  describe,
  POSTGRES_KEYS,
  REDIS_KEYS,
  SPACES_KEYS,
  LIFTOFF_METADATA_KEYS,
  VAULT_PROBE_KEYS,
};
