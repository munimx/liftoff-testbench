'use strict';

const database = require('./probes/database');
const cache = require('./probes/cache');

/**
 * Worker component.
 *
 * Deployed as a second Liftoff service with no HTTP port, this proves two things
 * the web service cannot: that Liftoff runs non-web components at all, and that
 * resource bindings reach them too. It writes a heartbeat the web dashboard
 * reads back, so worker health is visible without exposing the worker.
 */

const INTERVAL_MS = Number(process.env.WORKER_INTERVAL_MS) || 20_000;
const SERVICE_NAME = process.env.TESTBENCH_ROLE || 'worker';

let iteration = 0;
let consecutiveFailures = 0;

async function beat() {
  iteration += 1;

  try {
    const db = database.client();
    if (!db || !process.env.DATABASE_URL) {
      throw new Error('no database bound — cannot record heartbeat');
    }

    await db.workerHeartbeat.create({
      data: { iteration, note: `${SERVICE_NAME} alive` },
    });

    // Touch the cache too, so a worker-only cache binding failure is visible.
    let cacheNote = 'cache not bound';
    if (process.env.REDIS_URL) {
      try {
        await cache.increment();
        cacheNote = 'cache ok';
      } catch (error) {
        cacheNote = `cache error: ${error.message.split('\n')[0]}`;
      }
    }

    consecutiveFailures = 0;
    console.log(`[worker] heartbeat ${iteration} written (${cacheNote})`);
  } catch (error) {
    consecutiveFailures += 1;
    console.error(`[worker] heartbeat ${iteration} failed: ${error.message.split('\n')[0]}`);
    // Keep running regardless. A worker that exits is restarted by App Platform
    // in a loop, which hides the real problem behind a crash-loop.
  }
}

async function recordBoot() {
  try {
    const db = database.client();
    if (!db || !process.env.DATABASE_URL) return;
    await db.bootLog.create({
      data: {
        service: SERVICE_NAME,
        commitSha: process.env.COMMIT_SHA || process.env.GIT_SHA || null,
        region: process.env.DO_REGION || null,
        project: process.env.LIFTOFF_PROJECT || null,
        environment: process.env.LIFTOFF_ENVIRONMENT || null,
      },
    });
  } catch (error) {
    console.warn(`[worker] could not record boot: ${error.message.split('\n')[0]}`);
  }
}

async function main() {
  console.log(`[worker] starting, interval ${INTERVAL_MS}ms`);
  console.log(`[worker] project=${process.env.LIFTOFF_PROJECT ?? '-'} env=${process.env.LIFTOFF_ENVIRONMENT ?? '-'}`);
  await recordBoot();
  await beat();
  setInterval(beat, INTERVAL_MS);
}

process.on('SIGTERM', () => {
  console.log(`[worker] SIGTERM after ${iteration} iterations, ${consecutiveFailures} consecutive failures`);
  process.exit(0);
});

main();
