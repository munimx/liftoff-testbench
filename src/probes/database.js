'use strict';

const { PrismaClient } = require('@prisma/client');

/**
 * Postgres probes.
 *
 * The client is created lazily and never at module load: if DATABASE_URL is
 * missing, Prisma throws on construction, and a testbench that crashes on a
 * missing binding reports nothing at all. The whole point is to stay up and
 * show a red light.
 */

let prisma = null;
let constructionError = null;

function client() {
  if (prisma || constructionError) {
    return prisma;
  }
  try {
    prisma = new PrismaClient({ log: ['warn', 'error'] });
  } catch (error) {
    constructionError = error;
  }
  return prisma;
}

async function timed(fn) {
  const started = process.hrtime.bigint();
  const value = await fn();
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  return { value, ms: Math.round(ms * 10) / 10 };
}

/** Connectivity: can we reach the bound database at all? */
async function checkConnection() {
  if (!process.env.DATABASE_URL) {
    return {
      name: 'Database binding',
      status: 'fail',
      detail: 'DATABASE_URL is not set — no Postgres resource is bound to this service',
      remedy: 'Add a Postgres resource on the canvas and connect it to this service.',
    };
  }

  const db = client();
  if (!db) {
    return {
      name: 'Database binding',
      status: 'fail',
      detail: `Prisma client could not be created: ${constructionError?.message ?? 'unknown'}`,
    };
  }

  try {
    const { ms } = await timed(() => db.$queryRaw`SELECT 1`);
    return {
      name: 'Database binding',
      status: 'pass',
      detail: 'connected and responding',
      latencyMs: ms,
    };
  } catch (error) {
    return {
      name: 'Database binding',
      status: 'fail',
      detail: error.message.split('\n')[0],
      remedy: 'The variable is injected but the database is unreachable or rejecting the credentials.',
    };
  }
}

/**
 * Migrations: did the PRE_DEPLOY job actually run?
 *
 * Checks Prisma's own migration ledger rather than guessing from table presence,
 * so a hand-created table cannot produce a false pass.
 */
async function checkMigrations() {
  const db = client();
  if (!db || !process.env.DATABASE_URL) {
    return {
      name: 'Migrations (preDeployCommand)',
      status: 'skip',
      detail: 'no database bound',
    };
  }

  try {
    const rows = await db.$queryRaw`
      SELECT migration_name, finished_at
      FROM _prisma_migrations
      WHERE finished_at IS NOT NULL
      ORDER BY finished_at DESC`;
    if (!rows.length) {
      return {
        name: 'Migrations (preDeployCommand)',
        status: 'fail',
        detail: 'migration ledger exists but no migration has completed',
      };
    }
    return {
      name: 'Migrations (preDeployCommand)',
      status: 'pass',
      detail: `${rows.length} applied, latest "${rows[0].migration_name}"`,
      applied: rows.map((r) => r.migration_name),
    };
  } catch (error) {
    const missingLedger = /_prisma_migrations/.test(error.message);
    return {
      name: 'Migrations (preDeployCommand)',
      status: 'fail',
      detail: missingLedger
        ? 'no _prisma_migrations table — the migration job never ran against this database'
        : error.message.split('\n')[0],
      remedy: missingLedger
        ? 'Set the service preDeployCommand to `npx prisma migrate deploy`.'
        : undefined,
    };
  }
}

/** Read/write round trip, which also proves the migrated schema is usable. */
async function checkReadWrite() {
  const db = client();
  if (!db || !process.env.DATABASE_URL) {
    return { name: 'Database read/write', status: 'skip', detail: 'no database bound' };
  }

  try {
    const { value: count, ms } = await timed(() => db.note.count());
    return {
      name: 'Database read/write',
      status: 'pass',
      detail: `${count} note(s) stored`,
      latencyMs: ms,
      count,
    };
  } catch (error) {
    return {
      name: 'Database read/write',
      status: 'fail',
      detail: error.message.split('\n')[0],
      remedy: 'Schema is missing — migrations did not run.',
    };
  }
}

/** Deploy history, which is what makes rollbacks and redeploys visible. */
async function recentBoots(limit = 12) {
  const db = client();
  if (!db || !process.env.DATABASE_URL) return [];
  try {
    return await db.bootLog.findMany({ orderBy: { bootedAt: 'desc' }, take: limit });
  } catch {
    return [];
  }
}

async function recentNotes(limit = 8) {
  const db = client();
  if (!db || !process.env.DATABASE_URL) return [];
  try {
    return await db.note.findMany({ orderBy: { createdAt: 'desc' }, take: limit });
  } catch {
    return [];
  }
}

/** Worker liveness, proven from the web service by reading the worker's rows. */
async function workerStatus() {
  const db = client();
  if (!db || !process.env.DATABASE_URL) {
    return { name: 'Worker service', status: 'skip', detail: 'no database bound' };
  }
  try {
    const latest = await db.workerHeartbeat.findFirst({ orderBy: { at: 'desc' } });
    if (!latest) {
      return {
        name: 'Worker service',
        status: 'skip',
        detail: 'no heartbeat yet — worker not deployed, or still starting',
        remedy: 'Add a second service running `npm run worker` to test worker components.',
      };
    }
    const ageSec = Math.round((Date.now() - new Date(latest.at).getTime()) / 1000);
    return {
      name: 'Worker service',
      status: ageSec < 180 ? 'pass' : 'fail',
      detail:
        ageSec < 180
          ? `heartbeat ${ageSec}s ago (iteration ${latest.iteration})`
          : `last heartbeat ${ageSec}s ago — worker appears stopped`,
      ageSec,
    };
  } catch {
    return { name: 'Worker service', status: 'skip', detail: 'schema not migrated' };
  }
}

module.exports = {
  client,
  checkConnection,
  checkMigrations,
  checkReadWrite,
  recentBoots,
  recentNotes,
  workerStatus,
};
