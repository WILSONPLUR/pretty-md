import test from 'node:test';
import assert from 'node:assert/strict';
import { createReaderAssets } from '../src/reader-assets.js';

function storage() {
  const objects = new Map();
  const reads = [];
  let puts = 0;
  return {
    objects, reads, puts: () => puts,
    async put(key, body) { puts++; objects.set(key, body); },
    async get(key) { reads.push(key); return objects.has(key) ? { text: async () => objects.get(key) } : null; },
  };
}

test('a new deployment serves every old lazy chunk and entry from immutable storage', async () => {
  const bucket = storage();
  const oldAssets = { '/assets/app-OLD.js': 'import("./chunk-EDITOR.js")', '/assets/chunk-EDITOR.js': 'export const editor = "old"' };
  const old = createReaderAssets(oldAssets);
  await old.retain(bucket);
  // The old editor was never requested by the reader before deployment.
  const next = createReaderAssets({ '/assets/app-NEW.js': 'new app', '/assets/chunk-NEW.js': 'new editor' });
  await next.retain(bucket);
  for (const [path, body] of Object.entries(oldAssets)) {
    const response = await next.response(path, 'GET', bucket);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /31536000, immutable/);
    assert.match(response.headers.get('content-type'), /javascript/);
    assert.equal(await response.text(), body);
    const head = await next.response(path, 'HEAD', bucket);
    assert.equal(await head.text(), '');
  }
  bucket.reads.length = 0;
  assert.equal(await (await next.response('/assets/app-NEW.js', 'GET', bucket)).text(), 'new app');
  assert.equal(bucket.reads.length, 0, 'current assets must not read storage');
});

test('retention is shared across concurrent requests and retries after a failed archive', async () => {
  const bucket = storage();
  const assets = createReaderAssets({ '/assets/app-ABC.js': 'app', '/assets/chunk-DEF.js': 'editor' });
  const put = bucket.put;
  let fail = true;
  bucket.put = async (...args) => { if (fail) throw new Error('offline'); return put(...args); };
  await assert.rejects(assets.retain(bucket), /Unable to retain/);
  fail = false;
  await Promise.all([assets.retain(bucket), assets.retain(bucket), assets.retain(bucket)]);
  assert.equal(bucket.puts(), 2);
  await assets.retain(bucket);
  assert.equal(bucket.puts(), 2);
});

test('asset fallback cannot read documents, arbitrary keys, or accept writes', async () => {
  const bucket = storage();
  const assets = createReaderAssets({});
  for (const path of ['/assets/../views/private', '/assets/views/private', '/assets/logo.svg', '/views/private', '/assets/app-ABC.js/extra']) {
    assert.equal(await assets.response(path, 'GET', bucket), null);
  }
  assert.equal(await assets.response('/assets/app-ABC.js', 'PUT', bucket), null);
  assert.equal(bucket.reads.length, 0);
  assert.equal(await assets.response('/assets/chunk-MISSING.js', 'GET', bucket), null);
  assert.equal(await assets.response('/assets/chunk-MISSING.js', 'GET'), null);
});
