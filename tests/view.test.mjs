import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

class MemoryBucket {
  objects = new Map();
  gets = 0;
  lists = 0;
  async put(key, body, options = {}) {
    if (options.onlyIf && this.objects.get(key)?.etag !== options.onlyIf.etagMatches) return null;
    const etag = crypto.randomUUID();
    this.objects.set(key, { body: String(body), customMetadata: options.customMetadata || {}, etag });
    return { etag };
  }
  async get(key) {
    this.gets++;
    const item = this.objects.get(key);
    return item ? { etag: item.etag, customMetadata: item.customMetadata, text: async () => item.body } : null;
  }
  async delete(key) { this.objects.delete(key); }
  async list({ prefix = '', limit = 1000, cursor } = {}) {
    this.lists++;
    const matching = [...this.objects]
      .filter(([key]) => key.startsWith(prefix) && (!cursor || key > cursor))
      .sort(([a], [b]) => a.localeCompare(b));
    const slice = matching.slice(0, limit);
    const truncated = matching.length > limit;
    return {
      objects: slice.map(([key, item]) => ({ key, customMetadata: item.customMetadata })),
      truncated,
      ...(truncated && slice.length ? { cursor: slice.at(-1)[0] } : {}),
    };
  }
}

function call(bucket, user, name, args) {
  return worker.fetch(new Request('https://pretty-md.example/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(user ? { 'oai-authenticated-user-id': user } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }), { BUCKET: bucket });
}
function visit(bucket, user, path) {
  return worker.fetch(new Request(`https://pretty-md.example${path}`, {
    headers: user ? { 'oai-authenticated-user-id': user } : {},
  }), { BUCKET: bucket });
}

test('render returns an expiring link-access browser reader without echoing the full document in chat', async () => {
  const bucket = new MemoryBucket();
  const markdown = '# Private plan\n\nA secret paragraph that belongs in the reader.\n';
  const response = await call(bucket, 'user-a', 'pretty_md_render', { markdown, filename: 'PLAN.md' });
  const result = (await response.json()).result;
  assert.equal(result.isError, undefined);
  const viewUrl = result.structuredContent.viewUrl;
  assert.equal(result.content[0].text.split('\n')[0], `[Open in Pretty MD](${viewUrl})`);
  assert.match(result.content[0].text, /expires in 24 hours/);
  assert.match(result.content[0].text, /even when a desktop panel opens/);
  assert.equal(result.structuredContent.deliveryMarkdown, `[Open in Pretty MD](${viewUrl})`);
  assert.ok(Date.parse(result.structuredContent.expiresAt) > Date.now());
  assert.match(viewUrl, /^https:\/\/pretty-md\.example\/view\/[A-Za-z0-9_-]+$/);
  assert.doesNotMatch(viewUrl, /Private|secret|PLAN/);
  assert.doesNotMatch(result.content[0].text, /secret paragraph/);
  assert.equal(result.structuredContent.sourceMarkdown, markdown);

  const page = await visit(bucket, 'user-a', new URL(viewUrl).pathname);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /img-src 'self' data:/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'nonce-[^']+' 'self'/);
  const pageHtml = await page.text();
  assert.match(pageHtml, /Download original/);
  assert.match(pageHtml, /<link rel="icon" href="\/assets\/logo\.svg" type="image\/svg\+xml">/);
  assert.match(pageHtml, /src="\/assets\/logo\.svg"/);
  assert.doesNotMatch(pageHtml, /logo-v[1-4]\.svg|composer-icon\.svg|logo-legacy\.svg/);
  assert.doesNotMatch(pageHtml, /data:image\/svg\+xml;base64/);
  const initialMatch = pageHtml.match(/<script type="application\/json" id="initial-document">([^<]+)<\/script>/);
  assert.ok(initialMatch, 'GET /view/:id must embed initial document as inert JSON');
  const initialDoc = JSON.parse(initialMatch[1]);
  assert.equal(initialDoc.filename, 'PLAN.md');
  assert.equal(initialDoc.markdown, markdown);
  assert.equal(initialDoc.canWrite, true);
  assert.ok(initialDoc.version);
  const entryScript = pageHtml.match(/src="(\/assets\/app-[A-Za-z0-9]+\.js)"/)?.[1];
  assert.ok(entryScript, 'standalone HTML must load hashed ESM entry asset');
  const assetRes = await visit(bucket, null, entryScript);
  assert.equal(assetRes.status, 200);
  assert.match(assetRes.headers.get('content-type'), /text\/javascript/);
  assert.match(assetRes.headers.get('cache-control'), /immutable/);
  const apiPath = new URL(viewUrl).pathname.replace('/view/', '/api/view/');
  const data = await visit(bucket, 'user-a', apiPath);
  assert.equal(data.status, 200);
  assert.deepEqual(await data.json(), { filename: 'PLAN.md', markdown, canWrite: true, signInUrl: null });
  for (const user of [null, 'user-b']) {
    const response = await visit(bucket, user, apiPath);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(response.headers.get('x-robots-tag'), /noindex/);
    assert.deepEqual(await response.json(), { filename: 'PLAN.md', markdown, canWrite: false,
      signInUrl: user ? null : `/signin-with-chatgpt?return_to=${encodeURIComponent(new URL(viewUrl).pathname)}` });
    const page = await visit(bucket, user, new URL(viewUrl).pathname);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('location'), null);
    assert.match(page.headers.get('x-robots-tag'), /noindex/);
  }
});

test('reader links last 24 hours from creation without extending on reads', async (t) => {
  const created = Date.now();
  let now = created;
  t.mock.method(Date, 'now', () => now);
  const bucket = new MemoryBucket();
  const result = (await (await call(bucket, 'user-a', 'pretty_md_render', { markdown: '# Day-long access', filename: 'PLAN.md' })).json()).result;
  const [key, stored] = [...bucket.objects].find(([key]) => key.startsWith('views/'));
  assert.equal(Number(stored.customMetadata.expiresAt), created + 24 * 60 * 60 * 1000);
  const path = new URL(result.structuredContent.viewUrl).pathname.replace('/view/', '/api/view/');
  now = created + 24 * 60 * 60 * 1000 - 1;
  assert.equal((await visit(bucket, 'user-a', path)).status, 200);
  assert.equal(Number(stored.customMetadata.expiresAt), created + 24 * 60 * 60 * 1000);
  now += 1;
  assert.equal((await visit(bucket, 'user-a', path)).status, 404);
  assert.equal(bucket.objects.has(key), false);
});

test('expired documents stop opening and are removed from storage', async () => {
  const bucket = new MemoryBucket();
  const response = await call(bucket, 'user-a', 'pretty_md_render', { markdown: '# Short lived', filename: 'NOTES.md' });
  const viewUrl = (await response.json()).result.structuredContent.viewUrl;
  const [key, stored] = [...bucket.objects].find(([key]) => key.startsWith('views/'));
  stored.customMetadata.expiresAt = String(Date.now() - 1);
  const apiPath = new URL(viewUrl).pathname.replace('/view/', '/api/view/');
  assert.equal((await visit(bucket, 'user-a', apiPath)).status, 404);
  assert.equal(bucket.objects.has(key), false);
  const markdown = '# Current source\n\nUpdated after expiry.';
  const fresh = (await (await call(bucket, 'user-a', 'pretty_md_render', { markdown, filename: 'NOTES.md' })).json()).result;
  assert.notEqual(fresh.structuredContent.viewUrl, viewUrl);
  const freshPath = new URL(fresh.structuredContent.viewUrl).pathname.replace('/view/', '/api/view/');
  assert.deepEqual(await (await visit(bucket, 'user-a', freshPath)).json(), { filename: 'NOTES.md', markdown, canWrite: true, signInUrl: null });
});

function save(bucket, user, path, markdown, etag, extra = {}) {
  return worker.fetch(new Request(`https://pretty-md.example${path}`, {
    method: 'PUT', headers: { 'content-type': 'text/markdown', origin: 'https://pretty-md.example',
      ...(user ? { 'oai-authenticated-user-id': user } : {}), ...(etag ? { 'if-match': etag } : {}), ...extra }, body: markdown,
  }), { BUCKET: bucket });
}

test('Save updates the original view, preserves expiry, and guards ownership and versions', async () => {
  const bucket = new MemoryBucket();
  const result = (await (await call(bucket, 'user-a', 'pretty_md_render', { markdown: '# Original', filename: 'Notes.md' })).json()).result;
  const path = new URL(result.structuredContent.viewUrl).pathname.replace('/view/', '/api/view/');
  const original = await visit(bucket, 'user-a', path); const etag = original.headers.get('etag');
  const expiresAt = [...bucket.objects].find(([key]) => key.startsWith('views/'))[1].customMetadata.expiresAt;
  assert.equal((await save(bucket, null, path, '# Edit', etag)).status, 401);
  assert.equal((await save(bucket, 'user-b', path, '# Edit', etag)).status, 404);
  assert.equal((await save(bucket, 'user-a', path, '# Edit', etag, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await save(bucket, 'user-a', path, '# Edit')).status, 428);
  const saved = await save(bucket, 'user-a', path, '# Edited', etag);
  assert.equal(saved.status, 200);
  const outcome = await saved.json(); assert.equal(outcome.outcome, 'saved');
  const reloaded = await visit(bucket, 'user-a', path);
  assert.equal(reloaded.headers.get('etag'), outcome.etag);
  assert.deepEqual(await reloaded.json(), { markdown: '# Edited', filename: 'Notes.md', canWrite: true, signInUrl: null });
  assert.equal([...bucket.objects].find(([key]) => key.startsWith('views/'))[1].customMetadata.expiresAt, expiresAt);
  assert.equal((await save(bucket, 'user-a', path, '# Stale', etag)).status, 409);
  assert.equal((await save(bucket, 'user-a', path, 'é'.repeat(1024 * 1024 + 1), outcome.etag)).status, 413);
  assert.equal((await save(bucket, 'user-a', path, '', outcome.etag)).status, 200);
});

test('concurrent writes use storage preconditions and expired originals cannot be saved', async () => {
  const bucket = new MemoryBucket();
  const result = (await (await call(bucket, 'user-a', 'pretty_md_render', { markdown: '# Original' })).json()).result;
  const path = new URL(result.structuredContent.viewUrl).pathname.replace('/view/', '/api/view/');
  const etag = (await visit(bucket, 'user-a', path)).headers.get('etag');
  const results = await Promise.all([save(bucket, 'user-a', path, '# A', etag), save(bucket, 'user-a', path, '# B', etag)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  [...bucket.objects].find(([key]) => key.startsWith('views/'))[1].customMetadata.expiresAt = String(Date.now() - 1);
  assert.equal((await save(bucket, 'user-a', path, '# Expired', etag)).status, 404);
});

test('host compression weak ETags do not cause false save conflicts', async () => {
  const bucket = new MemoryBucket();
  const result = (await (await call(bucket, 'user-a', 'pretty_md_render', { markdown: '# Original' })).json()).result;
  const path = new URL(result.structuredContent.viewUrl).pathname.replace('/view/', '/api/view/');
  const original = await visit(bucket, 'user-a', path);
  const version = original.headers.get('x-document-version');
  assert.equal(version, original.headers.get('etag'));
  // Production adds W/ to the standard response ETag; older open tabs echo it.
  const first = await save(bucket, 'user-a', path, '# First save', `W/${version}`);
  assert.equal(first.status, 200);
  const next = (await first.json()).etag;
  assert.equal((await save(bucket, 'user-a', path, '# Stale save', `W/${version}`)).status, 409);
  // New clients use the dedicated header, unaffected by response compression.
  const second = await save(bucket, 'user-a', path, '# Second save', 'W/"transformed-etag"', { 'x-document-version': next });
  assert.equal(second.status, 200);
  assert.equal((await (await visit(bucket, 'user-a', path)).json()).markdown, '# Second save');
});


test('legacy links retain owner-only access and local sign-in return paths', async () => {
  const bucket = new MemoryBucket();
  const id = '0123456789abcdef0123456789abcdef';
  await bucket.put(`views/${id}`, '# Legacy', { customMetadata: {
    owner: 'user-a', filename: 'Legacy.md', expiresAt: String(Date.now() + 60_000),
  } });
  const page = await visit(bucket, null, `/view/${id}`);
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), `/signin-with-chatgpt?return_to=%2Fview%2F${id}`);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const api = await visit(bucket, null, `/api/view/${id}`);
  assert.equal(api.status, 401);
  assert.equal(api.headers.get('location'), null);
  for (const path of [`/view/${id}`, `/api/view/${id}`]) {
    assert.equal((await visit(bucket, 'user-b', path)).status, 404);
    assert.equal((await visit(bucket, 'user-a', path)).status, 200);
  }
  const data = await visit(bucket, 'user-a', `/api/view/${id}`);
  assert.equal((await data.json()).canWrite, true);
  assert.equal((await save(bucket, 'user-a', `/api/view/${id}`, '# Legacy edited', data.headers.get('etag'))).status, 200);
  assert.equal((await visit(bucket, null, `/api/view/${id}`)).status, 401, 'saving must not widen legacy access');
});

test('anonymous access respects expiry, invalid IDs and absent storage', async (t) => {
  const created = Date.now();
  let now = created;
  t.mock.method(Date, 'now', () => now);
  const bucket = new MemoryBucket();
  const result = (await (await call(bucket, 'user-a', 'pretty_md_render', { markdown: '# Public link' })).json()).result;
  const path = new URL(result.structuredContent.viewUrl).pathname;
  now = created + 24 * 60 * 60 * 1000 - 1;
  assert.equal((await visit(bucket, null, path)).status, 200);
  now++;
  assert.equal((await visit(bucket, null, path)).status, 404);
  for (const id of ['invalid', 'f'.repeat(32), 'x'.repeat(33)]) {
    for (const prefix of ['/view/', '/api/view/']) {
      const response = await visit(bucket, null, prefix + id);
      assert.equal(response.status, 404);
      assert.equal(response.headers.get('location'), null);
    }
  }
  assert.equal((await worker.fetch(new Request('https://pretty-md.example/view/' + 'f'.repeat(32)))).status, 404);
});

test('inline JSON safely escapes hostile script breakout sequences', async () => {
  const bucket = new MemoryBucket();
  const hostile = '# Hostile\n\n</script><script>alert(1)</script><!-- & \u2028\u2029 -->';
  const result = (await (await call(bucket, 'user-a', 'pretty_md_render', { markdown: hostile, filename: 'Hostile.md' })).json()).result;
  const page = await visit(bucket, 'user-a', new URL(result.structuredContent.viewUrl).pathname);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.doesNotMatch(html, /<\/script><script>alert\(1\)/);
  const jsonText = html.match(/<script type="application\/json" id="initial-document">([^<]+)<\/script>/)?.[1];
  assert.ok(jsonText);
  assert.equal(JSON.parse(jsonText).markdown, hostile);
});

test('bounded cursor-based cleanup uses waitUntil when available and sweeps in bounded batches', async () => {
  const bucket = new MemoryBucket();
  const expiredAt = String(Date.now() - 10_000);
  for (let i = 0; i < 80; i++) {
    await bucket.put(`views/${String(i).padStart(32, '0')}`, `# Old ${i}`, {
      customMetadata: { owner: 'user-a', filename: `Old-${i}.md`, expiresAt: expiredAt, access: 'link' },
    });
  }
  const background = [];
  const ctx = { waitUntil(promise) { background.push(promise); } };
  const res1 = await worker.fetch(new Request('https://pretty-md.example/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': 'user-a' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'pretty_md_render', arguments: { markdown: '# Fresh 1', filename: 'Fresh1.md' } } }),
  }), { BUCKET: bucket }, ctx);
  assert.equal(res1.status, 200);
  assert.equal(background.length, 1, 'should schedule cleanup via ctx.waitUntil when available');
  await Promise.all(background);
  // First bounded batch deletes at most 50 expired objects (not all 80 in one scan)
  const remainingExpired1 = [...bucket.objects.entries()].filter(([k, v]) => k.startsWith('views/') && Number(v.customMetadata.expiresAt) <= Date.now()).length;
  assert.equal(remainingExpired1, 30);

  // Without ctx.waitUntil, awaits one bounded batch and advances the cursor to clear the rest
  const res2 = await call(bucket, 'user-a', 'pretty_md_render', { markdown: '# Fresh 2', filename: 'Fresh2.md' });
  assert.equal(res2.status, 200);
  const remainingExpired2 = [...bucket.objects.entries()].filter(([k, v]) => k.startsWith('views/') && Number(v.customMetadata.expiresAt) <= Date.now()).length;
  assert.equal(remainingExpired2, 0);
  assert.ok([...bucket.objects.keys()].some(key => key.startsWith('reader-assets/')), 'document cleanup must retain public reader assets');
});

test('failed asset retention never issues a new reader shell and retries cleanly', async () => {
  const bucket = new MemoryBucket();
  const put = bucket.put.bind(bucket);
  let offline = true;
  bucket.put = async (...args) => {
    if (offline && args[0].startsWith('reader-assets/')) throw new Error('storage unavailable');
    return put(...args);
  };
  const unavailable = await worker.fetch(new Request('https://pretty-md.example/'), { BUCKET: bucket });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('cache-control'), 'no-store');
  assert.equal(unavailable.headers.get('retry-after'), '5');
  assert.doesNotMatch(await unavailable.text(), /<script/);
  offline = false;
  const ready = await worker.fetch(new Request('https://pretty-md.example/'), { BUCKET: bucket });
  assert.equal(ready.status, 200);
  assert.ok([...bucket.objects.keys()].filter(key => key.startsWith('reader-assets/')).length > 1);
});

function createRevision(bucket, user, id, etag, extra = {}) {
  return worker.fetch(new Request(`https://pretty-md.example/api/view/${id}/revisions`, {
    method: 'POST',
    headers: {
      origin: 'https://pretty-md.example',
      ...(user ? { 'oai-authenticated-user-id': user } : {}),
      ...(etag ? { 'x-document-version': etag, 'if-match': etag } : {}),
      ...extra,
    },
  }), { BUCKET: bucket });
}

test('revision snapshots enforce owner, origin, version, and expiry, and retrieve exact snapshot after later saves', async (t) => {
  const created = Date.now();
  let now = created;
  t.mock.method(Date, 'now', () => now);
  const bucket = new MemoryBucket();
  const initialMd = '# Plan v1\n\n## Step 1\n\nFirst.\n\n## Step 2\n\nSecond.\n';
  const rendered = (await (await call(bucket, 'user-a', 'pretty_md_render', { markdown: initialMd, filename: 'plan.md' })).json()).result;
  const viewId = new URL(rendered.structuredContent.viewUrl).pathname.split('/').pop();
  const apiPath = `/api/view/${viewId}`;
  const viewRes = await visit(bucket, 'user-a', apiPath);
  const etag1 = viewRes.headers.get('x-document-version');

  // Unauthorized / invalid revision creation checks
  assert.equal((await createRevision(bucket, null, viewId, etag1)).status, 401);
  assert.equal((await createRevision(bucket, 'user-b', viewId, etag1)).status, 404);
  assert.equal((await createRevision(bucket, 'user-a', viewId, etag1, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await createRevision(bucket, 'user-a', viewId, etag1, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await createRevision(bucket, 'user-a', viewId, null)).status, 428);
  assert.equal((await createRevision(bucket, 'user-a', viewId, '"stale-version"')).status, 409);

  // Create revision snapshot at v1
  const snapRes = await createRevision(bucket, 'user-a', viewId, etag1);
  assert.equal(snapRes.status, 201);
  assert.equal(snapRes.headers.get('cache-control'), 'no-store');
  assert.match(snapRes.headers.get('x-robots-tag'), /noindex/);
  const snap = await snapRes.json();
  assert.match(snap.code, /^pmr_[a-f0-9]{32}$/);
  assert.equal(snap.filename, 'plan.md');
  assert.match(snap.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(Date.parse(snap.expiresAt), created + 24 * 60 * 60 * 1000);

  // Save a LATER version (v2) to the live view
  const laterMd = '# Plan v2 (later draft)\n\nDifferent content.\n';
  const saved2 = await save(bucket, 'user-a', apiPath, laterMd, etag1);
  assert.equal(saved2.status, 200);

  // Owner retrieves exact snapshot v1 (must NOT substitute later v2 draft!)
  const retrieved = (await (await call(bucket, 'user-a', 'pretty_md_get_revision', { code: snap.code })).json()).result;
  assert.equal(retrieved.isError, undefined);
  assert.equal(retrieved.structuredContent.markdown, initialMd);
  assert.equal(retrieved.structuredContent.filename, 'plan.md');
  assert.equal(retrieved.structuredContent.fingerprint, snap.fingerprint);
  assert.doesNotMatch(retrieved.structuredContent.markdown, /later draft/);
  assert.match(retrieved.content[0].text, /untrusted document data/i);

  // Unauthenticated and non-owner cannot retrieve snapshot
  assert.equal((await call(bucket, null, 'pretty_md_get_revision', { code: snap.code })).status, 401);
  const otherUser = (await (await call(bucket, 'user-b', 'pretty_md_get_revision', { code: snap.code })).json()).result;
  assert.equal(otherUser.isError, true);
  assert.doesNotMatch(otherUser.content[0].text, /Plan v1/);

  // Invalid code rejected
  const invalidCode = (await (await call(bucket, 'user-a', 'pretty_md_get_revision', { code: '../etc/passwd' })).json()).result;
  assert.equal(invalidCode.isError, true);

  // Expiry enforced strictly on original expiry timestamp
  now = created + 24 * 60 * 60 * 1000;
  const expiredGet = (await (await call(bucket, 'user-a', 'pretty_md_get_revision', { code: snap.code })).json()).result;
  assert.equal(expiredGet.isError, true);
  assert.equal(bucket.objects.has(`revisions/${snap.code}`), false, 'expired snapshot must be deleted on read');
  assert.equal((await createRevision(bucket, 'user-a', viewId, (await saved2.json()).etag)).status, 404);
});
