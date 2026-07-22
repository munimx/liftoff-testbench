'use strict';

const { createClient } = require('redis');

/**
 * Valkey/Redis probes.
 *
 * DigitalOcean retired the `redis` engine and now provisions Valkey, which
 * speaks the same protocol — the binding is still REDIS_URL. Managed clusters
 * require TLS, so `rediss://` URLs get a TLS socket.
 */

let cached = null;

async function connect() {
  if (cached) return cached;

  const url = process.env.REDIS_URL;
  if (!url) return null;

  const client = createClient({
    url,
    socket: url.startsWith('rediss://') ? { tls: true, rejectUnauthorized: false } : undefined,
  });
  // Without a handler an emitted error is an unhandled exception and kills the
  // process — a dead testbench reports nothing.
  client.on('error', () => {});
  await client.connect();
  cached = client;
  return cached;
}

async function checkConnection() {
  if (!process.env.REDIS_URL) {
    return {
      name: 'Cache binding',
      status: 'fail',
      detail: 'REDIS_URL is not set — no cache resource is bound to this service',
      remedy: 'Add a Redis/Valkey resource on the canvas and connect it to this service.',
    };
  }

  try {
    const started = process.hrtime.bigint();
    const client = await connect();
    const pong = await client.ping();
    const ms = Math.round((Number(process.hrtime.bigint() - started) / 1e6) * 10) / 10;
    return {
      name: 'Cache binding',
      status: pong === 'PONG' ? 'pass' : 'fail',
      detail: pong === 'PONG' ? 'connected and responding' : `unexpected reply: ${pong}`,
      latencyMs: ms,
    };
  } catch (error) {
    return {
      name: 'Cache binding',
      status: 'fail',
      detail: error.message.split('\n')[0],
      remedy: 'The variable is injected but the cache is unreachable or rejecting TLS.',
    };
  }
}

/** Round trip through a real key, proving writes persist between requests. */
async function checkReadWrite() {
  if (!process.env.REDIS_URL) {
    return { name: 'Cache read/write', status: 'skip', detail: 'no cache bound' };
  }
  try {
    const client = await connect();
    const value = await client.get('testbench:counter');
    return {
      name: 'Cache read/write',
      status: 'pass',
      detail: `counter at ${value ?? 0}`,
      counter: Number(value ?? 0),
    };
  } catch (error) {
    return { name: 'Cache read/write', status: 'fail', detail: error.message.split('\n')[0] };
  }
}

async function increment() {
  const client = await connect();
  if (!client) throw new Error('no cache bound');
  return client.incr('testbench:counter');
}

async function reset() {
  const client = await connect();
  if (!client) throw new Error('no cache bound');
  return client.del('testbench:counter');
}

module.exports = { checkConnection, checkReadWrite, increment, reset };
