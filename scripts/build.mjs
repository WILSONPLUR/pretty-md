import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFile, writeFile, stat, mkdir, cp } from 'node:fs/promises';
import { Script } from 'node:vm';
import { gzipSync } from 'node:zlib';

const INITIAL_JS_GZIP_BUDGET = 45 * 1024;
const [standalone, embedded, css, html, logoSvgBytes] = await Promise.all([
  build({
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
  }),
  build({
    entryPoints: ['src/app.js'],
    bundle: true,
    splitting: false,
    minify: true,
    format: 'iife',
    target: ['es2022'],
    write: false,
    legalComments: 'none',
    define: { __EMBEDDED__: 'true' },
  }),
  build({ entryPoints: ['src/styles.css'], bundle: true, minify: true, write: false }),
  readFile('src/reader.html', 'utf8'),
  readFile('assets/logo.svg'),
]);

const standaloneAssets = {};
const assetBuffers = new Map();
let entryAssetPath = null;
let entryMetaKey = null;

for (const file of standalone.outputFiles) {
  const rel = file.path.replace(/^.*?(assets\/[^/]+)$/, '$1');
  const route = `/${rel}`;
  standaloneAssets[route] = file.text;
  assetBuffers.set(rel, file.contents);
  if (/^\/assets\/app-[A-Z0-9]+\.js$/i.test(route)) {
    entryAssetPath = route;
    entryMetaKey = rel;
  }
}
if (!entryAssetPath || !entryMetaKey) throw new Error('Unable to locate standalone reader ESM entry chunk.');

// Compute initial JS gzip size: entry chunk plus all transitive static imports.
const initialKeys = new Set();
const queue = [entryMetaKey];
while (queue.length) {
  const key = queue.shift();
  if (initialKeys.has(key)) continue;
  initialKeys.add(key);
  const outputMeta = standalone.metafile.outputs[key];
  if (!outputMeta) continue;
  for (const imp of outputMeta.imports || []) {
    if (imp.kind === 'import-statement' && !imp.external && assetBuffers.has(imp.path)) {
      queue.push(imp.path);
    }
  }
}
let initialJsGzip = 0;
for (const key of initialKeys) {
  initialJsGzip += gzipSync(assetBuffers.get(key)).byteLength;
}
if (initialJsGzip > INITIAL_JS_GZIP_BUDGET) {
  throw new Error(`Standalone initial JS exceeds ${INITIAL_JS_GZIP_BUDGET / 1024} KiB gzip budget: ${(initialJsGzip / 1024).toFixed(1)} KiB (${[...initialKeys].join(', ')}).`);
}

const logoEtag = `"${createHash('sha256').update(logoSvgBytes).digest('hex').slice(0, 16)}"`;
const cssText = css.outputFiles[0].text;
const standaloneHtml = html
  .replace('__READER_SURFACE__', 'standalone')
  .replace('<!-- READER_FAVICON -->', '<link rel="icon" href="/assets/logo.svg" type="image/svg+xml">')
  .replace('<!-- READER_BRAND -->', '<span class="brand"><img src="/assets/logo.svg" alt="" width="20" height="20">pretty-md</span>')
  .replace('/* APP_STYLES */', () => cssText)
  .replace('<!-- APP_SCRIPT_TAG -->', `<script type="module" src="${entryAssetPath}"></script>`);

const embeddedScript = embedded.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
new Script(embeddedScript, { filename: 'pretty-md-reader.js' });
const embeddedHtml = html
  .replace('__READER_SURFACE__', 'embedded')
  .replace('<!-- READER_FAVICON -->', '')
  .replace('<!-- READER_BRAND -->', '')
  .replace('<!-- INITIAL_DOCUMENT -->', '')
  .replace('/* APP_STYLES */', () => cssText)
  .replace('<!-- APP_SCRIPT_TAG -->', () => `<script>${embeddedScript}</script>`);

const embeddedJsGzip = gzipSync(embedded.outputFiles[0].contents).byteLength;

await mkdir('worker', { recursive: true });
await build({
  entryPoints: ['src/worker.js'],
  loader: { '.svg': 'text', '.png': 'dataurl', '.md': 'text' },
  outfile: 'worker/index.js',
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2022'],
  legalComments: 'none',
  banner: {
    js: `const APP_HTML = ${JSON.stringify(standaloneHtml)}; const EMBEDDED_HTML = ${JSON.stringify(embeddedHtml)}; const STANDALONE_ASSETS = ${JSON.stringify(standaloneAssets)}; const LOGO_ETAG = ${JSON.stringify(logoEtag)};`,
  },
});
await mkdir('dist/server', { recursive: true });
// Test tooling uses the shipped hashes, rather than rebuilding an IIFE that
// cannot exercise module loading or the production CSP.
await writeFile('dist/reader-manifest.json', JSON.stringify({
  entry: entryAssetPath,
  lazy: Object.fromEntries(Object.entries(standalone.metafile.outputs)
    .filter(([, output]) => ['src/rich-document.js', 'src/highlighter.js', 'src/zip-export.js'].includes(output.entryPoint))
    .map(([path, output]) => [output.entryPoint, `/${path}`])),
}, null, 2));
await mkdir('dist/.openai', { recursive: true });
await cp('worker/index.js', 'dist/server/index.js');
try {
  await cp('.openai/hosting.json', 'dist/.openai/hosting.json');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  console.log('No local Sites binding: built for development without deployment metadata.');
}
console.log(
  `Built pretty-md: ${(Buffer.byteLength(standaloneHtml) / 1024).toFixed(0)} KB standalone shell, ${(initialJsGzip / 1024).toFixed(1)} KiB gzip initial JS (${Object.keys(standaloneAssets).length} ESM chunks), ${(Buffer.byteLength(embeddedHtml) / 1024).toFixed(0)} KB embedded (${(embeddedJsGzip / 1024).toFixed(1)} KiB gzip JS) + ${((await stat('worker/index.js')).size / 1024).toFixed(0)} KB MCP service.`,
);
