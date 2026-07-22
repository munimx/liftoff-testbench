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
  checkVaultVariables,
  checkBuildScope,
  checkServiceLinks,
  deploymentIdentity,
};
