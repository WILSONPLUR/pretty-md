import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import worker from '../worker/index.js';

const INITIAL_BUDGET_BYTES = 45 * 1024;

test('standalone reader initial ESM JS (including static shared chunks) stays within 45 KiB gzip budget', async () => {
  const result = await build({
    entryPoints: ['src/app.js'],
    bundle: true,
    splitting: true,
    minify: true,
    format: 'esm',
    target: ['es2022'],
    outdir: 'assets',
    entryNames: '[name]-[hash]',
    chunkNames: 'chunk-[hash]',
    metafile: true,
    write: false,
    legalComments: 'none',
    define: { __EMBEDDED__: 'false' },
  });
  const buffers = new Map();
  let entryKey = null;
  for (const file of result.outputFiles) {
    const rel = file.path.replace(/^.*?(assets\/[^/]+)$/, '$1');
    buffers.set(rel, file.contents);
    if (/^assets\/app-[A-Z0-9]+\.js$/i.test(rel)) entryKey = rel;
  }
  assert.ok(entryKey, 'must produce hashed app entry chunk');
  const initialKeys = new Set();
  const queue = [entryKey];
  while (queue.length) {
    const key = queue.shift();
    if (initialKeys.has(key)) continue;
    initialKeys.add(key);
    for (const imp of result.metafile.outputs[key]?.imports || []) {
      if (imp.kind === 'import-statement' && !imp.external && buffers.has(imp.path)) queue.push(imp.path);
    }
  }
  let gzipBytes = 0;
  for (const key of initialKeys) gzipBytes += gzipSync(buffers.get(key)).byteLength;
  assert.ok(gzipBytes <= INITIAL_BUDGET_BYTES, `initial JS gzip (${gzipBytes} B) exceeds 45 KiB budget`);
  assert.ok(result.outputFiles.length > initialKeys.size, 'editor, highlighter, and ZIP must be split into lazy chunks');
});

test('opening /view/:id performs one storage read, zero extra API fetches, and one initial render', async (t) => {
  const objects = new Map();
  let gets = 0;
  const bucket = {
    async put(key, body, options = {}) {
      const etag = crypto.randomUUID();
      objects.set(key, { body: String(body), customMetadata: options.customMetadata || {}, etag });
      return { etag };
    },
    async get(key) {
      gets++;
      const item = objects.get(key);
      return item ? { etag: item.etag, customMetadata: item.customMetadata, text: async () => item.body } : null;
    },
    async delete(key) { objects.delete(key); },
    async list() { return { objects: [], truncated: false }; },
  };

  const markdown = '# Fast plan\n\n## Alpha\n\nFirst paragraph.\n\n## Beta\n\nSecond paragraph.\n';
  const renderRes = await worker.fetch(new Request('https://pretty-md.example/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': 'user-a' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'pretty_md_render', arguments: { markdown, filename: 'plan.md' } } }),
  }), { BUCKET: bucket });
  const viewUrl = (await renderRes.json()).result.structuredContent.viewUrl;
  const viewPath = new URL(viewUrl).pathname;

  gets = 0;
  const pageRes = await worker.fetch(new Request(`https://pretty-md.example${viewPath}`, {
    headers: { 'oai-authenticated-user-id': 'user-a' },
  }), { BUCKET: bucket });
  assert.equal(pageRes.status, 200);
  assert.equal(gets, 1, 'GET /view/:id must read storage exactly once');
  const pageHtml = await pageRes.text();

  // Execute standalone bundle in JSDOM against the server-delivered HTML with inline #initial-document
  const [{ outputFiles }, template] = await Promise.all([
    build({ entryPoints: ['src/app.js'], bundle: true, write: false, format: 'iife', define: { __EMBEDDED__: 'false' } }),
    readFile(new URL('../src/reader.html', import.meta.url), 'utf8'),
  ]);
  const initialTag = pageHtml.match(/<script type="application\/json" id="initial-document">[^<]+<\/script>/)?.[0];
  assert.ok(initialTag, 'inline #initial-document tag must exist');
  const testHtml = template
    .replace('<!-- INITIAL_DOCUMENT -->', () => initialTag)
    .replace('<!-- APP_SCRIPT_TAG -->', () => `<script>${outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script>`);

  let fetchCalls = 0;
  let replaceChildrenCalls = 0;
  const dom = new JSDOM(testHtml, {
    url: `https://pretty-md.example${viewPath}`,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.TextEncoder = TextEncoder;
      window.Range.prototype.getClientRects = () => [];
      window.Range.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0 });
      window.fetch = async () => { fetchCalls++; throw new Error('Should not fetch /api/view/:id when inline JSON is present'); };
      window.matchMedia = () => ({ matches: false, addEventListener() {} });
      window.HTMLElement.prototype.scrollIntoView = function () {};
      window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
      window.HTMLDialogElement.prototype.close = function () { this.open = false; };
      const origReplace = window.Element.prototype.replaceChildren;
      window.Element.prototype.replaceChildren = function (...args) {
        if (this.id === 'document') replaceChildrenCalls++;
        return origReplace.apply(this, args);
      };
    },
  });
  t.after(() => dom.window.close());
  await new Promise((resolve) => dom.window.setTimeout(resolve, 40));

  assert.equal(fetchCalls, 0, 'initial view must use inline JSON without an extra /api/view/:id fetch');
  assert.equal(replaceChildrenCalls, 1, 'document DOM must be rendered exactly once on initial load');
  assert.equal(dom.window.document.getElementById('document').querySelector('h1').textContent, 'Fast plan');
  assert.equal(dom.window.document.getElementById('inline-editor').childElementCount, 0, 'Tiptap must not mount until Edit or draft recovery');

  // Reordering in Edit mode updates Read, Source, and TOC from the same draft
  dom.window.document.getElementById('edit-toggle').click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 40));
  assert.ok(dom.window.document.getElementById('inline-editor').querySelector('.ProseMirror'), 'Tiptap mounts on Edit');
  // Move H1 down 1 block using tap-friendly button
  dom.window.document.getElementById('move-block-down').click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 30));
  dom.window.document.getElementById('read-tab').click();
  const headingsInRead = Array.from(dom.window.document.querySelectorAll('#document h1, #document h2'), (h) => h.textContent);
  const headingsInToc = Array.from(dom.window.document.querySelectorAll('#toc a'), (a) => a.textContent);
  assert.deepEqual(headingsInRead, ['Alpha', 'Fast plan', 'Beta']);
  assert.deepEqual(headingsInToc, ['Alpha', 'Fast plan', 'Beta']);
  dom.window.document.getElementById('source-tab').click();
  assert.match(dom.window.document.getElementById('source').textContent, /^## Alpha\n\n# Fast plan/);
});
