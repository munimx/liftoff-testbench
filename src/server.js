'use strict';

const express = require('express');
const checks = require('./checks');
const ui = require('./ui');
const database = require('./probes/database');
const cache = require('./probes/cache');
const storage = require('./probes/storage');

const app = express();
app.use(express.json());

const PORT = Number(process.env.PORT) || 3000;
const SERVICE_NAME = process.env.TESTBENCH_ROLE || 'web';

/**
 * Liveness. Always 200 as long as the process is running, and deliberately does
 * not touch the database — App Platform restarts a container whose health check
 * fails, so tying liveness to a bound resource would turn "database
 * misconfigured" into an unreachable crash-looping app with no dashboard to
 * explain why. Use /ready for the strict signal.
 */
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: SERVICE_NAME, at: new Date().toISOString() });
});

/** Readiness. 503 unless the required bindings genuinely work. */
app.get('/ready', async (_req, res) => {
  try {
    const report = await checks.runAll();
    const ready = checks.isReady(report);
    res.status(ready ? 200 : 503).json({
      ready,
      verdict: report.verdict,
      failing: report.checks.filter((c) => c.status === 'fail').map((c) => c.name),
    });
  } catch (error) {
    res.status(503).json({ ready: false, error: error.message });
  }
});

/** Full machine-readable report — what CI and scripts should assert against. */
app.get('/api/status', async (_req, res) => {
  try {
    res.json(await checks.fullReport());
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/** Prometheus-style metrics, for scraping or eyeballing over time. */
app.get('/api/metrics', async (_req, res) => {
  try {
    const report = await checks.fullReport();
    const lines = [
      '# HELP testbench_check_status 1 = pass, 0 = fail, -1 = skip',
      '# TYPE testbench_check_status gauge',
    ];
    for (const check of report.checks) {
      const value = check.status === 'pass' ? 1 : check.status === 'fail' ? 0 : -1;
      const name = check.name.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase();
      lines.push(`testbench_check_status{check="${name}"} ${value}`);
      if (typeof check.latencyMs === 'number') {
        lines.push(`testbench_check_latency_ms{check="${name}"} ${check.latencyMs}`);
      }
    }
    lines.push(`testbench_checks_passed ${report.summary.passed}`);
    lines.push(`testbench_checks_failed ${report.summary.failed}`);
    lines.push(`testbench_checks_skipped ${report.summary.skipped}`);
    lines.push(`testbench_uptime_seconds ${report.uptimeSec}`);
    lines.push(`testbench_ready ${report.ready ? 1 : 0}`);
    res.type('text/plain').send(lines.join('\n') + '\n');
  } catch (error) {
    res.status(500).type('text/plain').send(`# error: ${error.message}\n`);
  }
});

/** Interactive proof: write a row through the injected DATABASE_URL. */
app.post('/api/db/notes', async (req, res) => {
  try {
    const db = database.client();
    if (!db) throw new Error('no database bound');
    const body = (req.body && req.body.body) || `manual write at ${new Date().toISOString()}`;
    const note = await db.note.create({ data: { body, source: SERVICE_NAME } });
    res.status(201).json({ ok: true, id: note.id, body: note.body });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message.split('\n')[0] });
  }
});

/** Interactive proof: increment a counter through the injected REDIS_URL. */
app.post('/api/cache/incr', async (_req, res) => {
  try {
    res.json({ ok: true, counter: await cache.increment() });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message.split('\n')[0] });
  }
});

app.post('/api/cache/reset', async (_req, res) => {
  try {
    await cache.reset();
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message.split('\n')[0] });
  }
});

/** Interactive proof: put an object in the bound Spaces bucket. */
app.post('/api/storage/put', async (_req, res) => {
  try {
    const key = await storage.putObject(`written by ${SERVICE_NAME} at ${new Date().toISOString()}`);
    res.status(201).json({ ok: true, key });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message.split('\n')[0] });
  }
});

/** Dashboard. */
app.get('/', async (_req, res) => {
  try {
    res.type('html').send(ui.render(await checks.fullReport()));
  } catch (error) {
    res
      .status(500)
      .type('html')
      .send(`<pre>testbench failed to render: ${error.message}</pre>`);
  }
});

/**
 * Records this container start. Best-effort: if the schema is missing the app
 * must still serve the dashboard that explains why.
 */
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
    console.warn(`[testbench] could not record boot: ${error.message.split('\n')[0]}`);
  }
}

app.listen(PORT, '0.0.0.0', async () => {
  console.log(`[testbench] ${SERVICE_NAME} listening on ${PORT}`);
  console.log(`[testbench] project=${process.env.LIFTOFF_PROJECT ?? '-'} env=${process.env.LIFTOFF_ENVIRONMENT ?? '-'}`);
  await recordBoot();
});
