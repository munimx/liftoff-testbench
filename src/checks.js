'use strict';

const database = require('./probes/database');
const cache = require('./probes/cache');
const storage = require('./probes/storage');
const platform = require('./probes/platform');
const env = require('./env');

const BOOTED_AT = Date.now();

/**
 * Runs every probe and reduces them to one verdict.
 *
 * Probes run concurrently and each is individually guarded: one probe throwing
 * must never blank the whole dashboard, because a blank dashboard is
 * indistinguishable from a dead deploy.
 */
async function runAll() {
  const guarded = (name, fn) =>
    Promise.resolve()
      .then(fn)
      .catch((error) => ({
        name,
        status: 'fail',
        detail: `probe crashed: ${error.message}`,
      }));

  const [
    dbConnection,
    migrations,
    dbReadWrite,
    worker,
    cacheConnection,
    cacheReadWrite,
    spaces,
  ] = await Promise.all([
    guarded('Database binding', database.checkConnection),
    guarded('Migrations (preDeployCommand)', database.checkMigrations),
    guarded('Database read/write', database.checkReadWrite),
    guarded('Worker service', database.workerStatus),
    guarded('Cache binding', cache.checkConnection),
    guarded('Cache read/write', cache.checkReadWrite),
    guarded('Spaces binding', storage.check),
  ]);

  const checks = [
    platform.checkMetadata(),
    dbConnection,
    migrations,
    dbReadWrite,
    cacheConnection,
    cacheReadWrite,
    spaces,
    worker,
    platform.checkBindingIntegrity(),
    platform.checkExpectedVariables(),
    platform.checkVaultVariables(),
    platform.checkBuildScope(),
    platform.checkServiceLinks(),
  ];

  const failed = checks.filter((c) => c.status === 'fail');
  const passed = checks.filter((c) => c.status === 'pass');
  const skipped = checks.filter((c) => c.status === 'skip');

  return {
    verdict: failed.length === 0 ? 'PASS' : 'FAIL',
    summary: {
      passed: passed.length,
      failed: failed.length,
      skipped: skipped.length,
      total: checks.length,
    },
    checks,
    identity: platform.deploymentIdentity(),
    uptimeSec: Math.round((Date.now() - BOOTED_AT) / 1000),
    bootedAt: new Date(BOOTED_AT).toISOString(),
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Readiness is stricter than the dashboard verdict: it ignores optional
 * features so a missing Spaces bucket does not make the service look unhealthy,
 * but a broken database does.
 */
function isReady(report) {
  const required = ['Database binding', 'Migrations (preDeployCommand)', 'Cache binding'];
  return report.checks
    .filter((c) => required.includes(c.name))
    .every((c) => c.status === 'pass');
}

async function fullReport() {
  const report = await runAll();
  const [boots, notes] = await Promise.all([database.recentBoots(), database.recentNotes()]);

  return {
    ...report,
    ready: isReady(report),
    env: env.inventory(),
    history: {
      boots: boots.map((b) => ({
        service: b.service,
        commitSha: b.commitSha,
        bootedAt: b.bootedAt,
        region: b.region,
      })),
      notes: notes.map((n) => ({ body: n.body, source: n.source, createdAt: n.createdAt })),
    },
  };
}

module.exports = { runAll, fullReport, isReady, BOOTED_AT };
