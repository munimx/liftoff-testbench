'use strict';

const { S3Client, PutObjectCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');

/**
 * Spaces probes.
 *
 * Spaces exposes an S3-compatible API, so the AWS S3 client is the supported way
 * to talk to it — the endpoint is always a DigitalOcean host. This is a Spaces
 * client, not AWS infrastructure.
 *
 * Liftoff injects bucket identity (SPACES_BUCKET/ENDPOINT/REGION) from the
 * binding, but deliberately not the access keys: those are account-level and
 * come from vault variables the operator sets. So "bucket bound but no
 * credentials" is a normal, distinct state and is reported as such rather than
 * as a failure of the binding.
 */

function credentials() {
  const accessKeyId = process.env.SPACES_ACCESS_KEY || process.env.SPACES_KEY;
  const secretAccessKey = process.env.SPACES_SECRET_KEY || process.env.SPACES_SECRET;
  return accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : null;
}

function client() {
  const creds = credentials();
  if (!creds || !process.env.SPACES_ENDPOINT) return null;

  const endpoint = process.env.SPACES_ENDPOINT.startsWith('http')
    ? process.env.SPACES_ENDPOINT
    : `https://${process.env.SPACES_ENDPOINT}`;

  return new S3Client({
    endpoint,
    region: process.env.SPACES_REGION || 'us-east-1',
    credentials: creds,
    forcePathStyle: false,
  });
}

async function check() {
  const bucket = process.env.SPACES_BUCKET;

  if (!bucket) {
    return {
      name: 'Spaces binding',
      status: 'skip',
      detail: 'SPACES_BUCKET is not set — no bucket bound to this service',
      remedy: 'Add a Spaces bucket on the canvas and connect it to this service.',
    };
  }

  if (!credentials()) {
    return {
      name: 'Spaces binding',
      status: 'skip',
      detail: `bucket "${bucket}" is bound, but no access keys are set`,
      remedy:
        'Liftoff injects bucket identity only. Add SPACES_ACCESS_KEY and SPACES_SECRET_KEY as environment variables.',
    };
  }

  try {
    const started = process.hrtime.bigint();
    const result = await client().send(
      new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 20, Prefix: 'testbench/' }),
    );
    const ms = Math.round((Number(process.hrtime.bigint() - started) / 1e6) * 10) / 10;
    return {
      name: 'Spaces binding',
      status: 'pass',
      detail: `bucket "${bucket}" reachable, ${result.KeyCount ?? 0} testbench object(s)`,
      latencyMs: ms,
      objects: (result.Contents ?? []).map((o) => ({ key: o.Key, size: o.Size })),
    };
  } catch (error) {
    return {
      name: 'Spaces binding',
      status: 'fail',
      detail: error.message.split('\n')[0],
      remedy: 'Bucket and credentials are present but the request was rejected.',
    };
  }
}

async function putObject(body) {
  const bucket = process.env.SPACES_BUCKET;
  const s3 = client();
  if (!bucket || !s3) throw new Error('Spaces is not fully configured');

  const key = `testbench/${Date.now()}.txt`;
  await s3.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'text/plain' }),
  );
  return key;
}

module.exports = { check, putObject };
