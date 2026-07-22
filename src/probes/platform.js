'use strict';

const env = require('../env');

/**
 * Platform probes — the things Liftoff controls that are not a bound resource:
 * metadata injection, the vault variable paths, BUILD-scope variables, and
 * service links.
 */

/** LIFTOFF_PROJECT / LIFTOFF_ENVIRONMENT are injected on every service. */
function checkMetadata() {
  const project = process.env.LIFTOFF_PROJECT;
  const environment = process.env.LIFTOFF_ENVIRONMENT;

  if (!project && !environment) {
    return {
      name: 'Liftoff metadata',
      status: 'fail',
      detail: 'neither LIFTOFF_PROJECT nor LIFTOFF_ENVIRONMENT is set',
      remedy: 'These are injected automatically — their absence means this container was not deployed by Liftoff.',
    };
  }
  if (!project || !environment) {
    return {
      name: 'Liftoff metadata',
      status: 'fail',
      detail: `only ${project ? 'LIFTOFF_PROJECT' : 'LIFTOFF_ENVIRONMENT'} is set`,
    };
  }
  return {
    name: 'Liftoff metadata',
    status: 'pass',
    detail: `${project} / ${environment}`,
  };
}

/**
 * Vault variables. Each probe key maps to a different Liftoff surface, so a
 * partial pass localises exactly which path is broken.
 */
function checkVaultVariables() {
  const keys = env.VAULT_PROBE_KEYS;
  const runtime = [keys.environmentScoped, keys.serviceScoped, keys.secret];
  const present = runtime.filter((key) => process.env[key]);

  if (present.length === 0) {
    return {
      name: 'Vault variables',
      status: 'skip',
      detail: 'none of the probe variables are set',
      remedy: `Set ${runtime.join(', ')} in the Liftoff UI to test the vault paths.`,
      expected: runtime,
    };
  }

  const missing = runtime.filter((key) => !process.env[key]);
  return {
    name: 'Vault variables',
    status: missing.length === 0 ? 'pass' : 'fail',
    detail:
      missing.length === 0
        ? `all ${runtime.length} probe variables injected`
        : `missing: ${missing.join(', ')}`,
    present,
    missing,
  };
}

/**
 * BUILD-scope variables never exist at runtime, so the Dockerfile records them
 * into build-info.json at build time and this reads the file back.
 */
function checkBuildScope() {
  const info = env.inventory().buildScope;

  if (!info) {
    return {
      name: 'Build-scope variables',
      status: 'skip',
      detail: 'no build-info.json — image was not built by this Dockerfile',
    };
  }

  const captured = info.buildVar && info.buildVar !== 'unset';
  return {
    name: 'Build-scope variables',
    status: captured ? 'pass' : 'skip',
    detail: captured
      ? `${env.VAULT_PROBE_KEYS.build} reached the builder`
      : `${env.VAULT_PROBE_KEYS.build} was not set at build time`,
    remedy: captured
      ? undefined
      : `Set ${env.VAULT_PROBE_KEYS.build} with BUILD scope in Liftoff to test build-time injection.`,
    buildInfo: info,
  };
}

/**
 * Bound variables must be present *and* usable.
 *
 * A binding that resolves to an empty string still arrives as a set variable,
 * so "present" is not the same as "working". Liftoff shipped exactly that bug:
 * an empty connection URI injected `DATABASE_URL=""`, the app booted, and the
 * first thing to touch the database failed with no usable logs. This check makes
 * that state visible from inside the container instead of leaving it to be
 * inferred from a crashed migration job.
 */
function checkBindingIntegrity() {
  const bound = [];
  for (const key of [...env.POSTGRES_KEYS.default, ...env.REDIS_KEYS.default]) {
    const raw = process.env[key];
    if (raw === undefined) continue;

    if (raw === '') {
      bound.push({ key, ok: false, detail: 'set but empty' });
      continue;
    }
    try {
      const url = new URL(raw);
      bound.push({
        key,
        ok: Boolean(url.hostname),
        detail: url.hostname ? `points at ${url.hostname}` : 'no host in URL',
      });
    } catch {
      bound.push({ key, ok: false, detail: 'not a parseable URL' });
    }
  }

  if (bound.length === 0) {
    return {
      name: 'Binding integrity',
      status: 'skip',
      detail: 'no resource bindings injected',
    };
  }

  const broken = bound.filter((entry) => !entry.ok);
  return {
    name: 'Binding integrity',
    status: broken.length === 0 ? 'pass' : 'fail',
    detail:
      broken.length === 0
        ? `${bound.length} bound variable(s) present and well-formed`
        : broken.map((entry) => `${entry.key}: ${entry.detail}`).join(', '),
    remedy:
      broken.length === 0
        ? undefined
        : 'The binding exists but carries no usable value — the resource produced no output for it.',
  };
}

/**
 * Asserts the variables the operator says they configured actually arrived.
 *
 * Set TESTBENCH_EXPECT_ENV to a comma-separated list of names. This is the
 * direct test for config that silently fails to reach the app: change something
 * in Liftoff, redeploy, and this line goes red if the deploy reported success
 * without applying it.
 */
function checkExpectedVariables() {
  const raw = process.env.TESTBENCH_EXPECT_ENV;
  if (!raw) {
    return {
      name: 'Expected variables',
      status: 'skip',
      detail: 'TESTBENCH_EXPECT_ENV is not set',
      remedy:
        'Set TESTBENCH_EXPECT_ENV to a comma-separated list of variable names to assert a config change actually landed.',
    };
  }

  const expected = raw
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const missing = expected.filter((name) => !process.env[name]);

  return {
    name: 'Expected variables',
    status: missing.length === 0 ? 'pass' : 'fail',
    detail:
      missing.length === 0
        ? `all ${expected.length} expected variable(s) arrived`
        : `missing: ${missing.join(', ')}`,
    remedy:
      missing.length === 0
        ? undefined
        : 'These were configured but never reached the container — the deploy did not apply the change.',
    expected,
    missing,
  };
}

/** Service links inject another service's internal URL under a chosen name. */
function checkServiceLinks() {
  const links = env.inventory().serviceLinks;
  if (links.length === 0) {
    return {
      name: 'Service links',
      status: 'skip',
      detail: 'no internal service URL detected',
      remedy: 'Draw an edge between two services on the canvas to inject one service URL into another.',
    };
  }
  return {
    name: 'Service links',
    status: 'pass',
    detail: links.map((l) => `${l.key} → ${l.detail}`).join(', '),
    links,
  };
}

/**
 * Deployment identity. Not pass/fail on its own — it is the context that makes
 * a rollback or a stale image obvious at a glance.
 */
function deploymentIdentity() {
  return {
    commitSha: process.env.COMMIT_SHA || process.env.GIT_SHA || null,
    region: process.env.DO_REGION || process.env.REGION || null,
    project: process.env.LIFTOFF_PROJECT || null,
    environment: process.env.LIFTOFF_ENVIRONMENT || null,
    instance: process.env.INSTANCE_SIZE || null,
    appName: process.env.APP_NAME || null,
    hostname: require('os').hostname(),
    nodeVersion: process.version,
    port: process.env.PORT || null,
    isPreview: /preview|pr-/i.test(process.env.LIFTOFF_ENVIRONMENT || ''),
  };
}

module.exports = {
  checkMetadata,
  checkBindingIntegrity,
  checkExpectedVariables,
  checkVaultVariables,
  checkBuildScope,
  checkServiceLinks,
  deploymentIdentity,
};
