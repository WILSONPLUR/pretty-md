import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

// CLI-first browser QA uses a separate temporary profile. Install the pinned
// optional CLI documented in docs/release.md; it is not a runtime dependency.
const run = promisify(execFile);
const binary = process.env.PLAYWRIGHT_CLI || 'playwright-cli';
const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(resolve(root, 'dist/reader-manifest.json'), 'utf8'));
await mkdir(resolve(root, '.context/tmp'), { recursive: true });
const output = await mkdtemp(resolve(root, '.context/tmp/browser-smoke-'));
const session = `pretty-md-smoke-${process.pid}`;
const config = resolve(output, 'cli.config.json');
await writeFile(config, JSON.stringify({ outputDir: output }));
await run(binary, ['--version']).catch(() => { throw new Error('Install @playwright/cli@0.1.22 or set PLAYWRIGHT_CLI; see docs/release.md.'); });

const server = spawn(process.execPath, ['scripts/dev.mjs'], { cwd: root, env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
let opened = false;
async function cli(...args) {
  const { stdout } = await run(binary, [`-s=${session}`, '--json', ...args], { cwd: root, maxBuffer: 2 * 1024 * 1024, timeout: 60_000 });
  const result = JSON.parse(stdout);
  if (result.isError || result.error) throw new Error(JSON.stringify(result));
  return result;
}

try {
  const origin = await new Promise((resolveReady, reject) => {
    let text = '';
    const timeout = setTimeout(() => reject(new Error('Preview server did not start.')), 15_000);
    server.once('error', error => { clearTimeout(timeout); reject(error); });
    server.once('exit', code => { clearTimeout(timeout); reject(new Error(`Preview server exited: ${code}`)); });
    server.stdout.on('data', chunk => {
      text += chunk;
      const url = text.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) { clearTimeout(timeout); resolveReady(url); }
    });
  });
  const markdown = '# Browser smoke\n\n## Move me\n\nBody.\n\n```js\nconst safe = 1;\n```\n\n<script>window.__prettyMdXss = true</script>\n';
  async function fixture() {
    const response = await fetch(`${origin}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'pretty_md_render', arguments: { markdown, filename: 'smoke.md' } } }),
    });
    const result = (await response.json()).result;
    assert.equal(result.isError, undefined);
    return result.structuredContent.viewUrl;
  }
  const normal = await fixture();
  const failure = await fixture();
  const settings = { origin, normal, failure, editorChunk: manifest.lazy['src/rich-document.js'], zipChunk: manifest.lazy['src/zip-export.js'], image: resolve(root, 'assets/logo-icon.png'), screenshot: resolve(output, 'reader.png') };
  const code = `async (page) => {
    const settings = ${JSON.stringify(settings)};
    const phase = __SMOKE_PHASE__;
    const check = (ok, message) => { if (!ok) throw new Error(message); };
    const errors = [];
    let expectedFailure = false;
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' && !(expectedFailure && message.text().includes('Failed to load resource'))) errors.push(message.text());
    });
    const responses = [];
    page.on('response', response => responses.push({ url: response.url(), status: response.status() }));
    if (phase === 'edit') {
    const documentResponse = await page.goto(settings.normal);
    check(documentResponse.headers()['content-security-policy'].includes("script-src 'nonce-"), 'production CSP missing');
    await page.locator('#document h1').waitFor();
    check(await page.locator('#inline-editor .ProseMirror').count() === 0, 'editor loaded eagerly');
    await page.locator('#document code .hljs-keyword').waitFor();
    check(!await page.evaluate(() => window.__prettyMdXss), 'hostile Markdown executed');
    check(!responses.some(r => r.url.includes('/api/view/')), 'initial view fetched document twice');
    await page.locator('#edit-toggle').click();
    await page.locator('.ProseMirror h1').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' edited');
    await page.keyboard.press('Alt+ArrowDown');
    await page.locator('#read-tab').click();
    check((await page.locator('#document h1').textContent()).includes('edited'), 'draft absent in Read');
    check((await page.locator('#toc a').first().textContent()) === 'Move me', 'TOC did not reorder');
    await page.locator('#source-tab').click();
    check((await page.locator('#source').textContent()).startsWith('## Move me'), 'Source did not reorder');

    // Simulate another tab writing while this tab has a dirty draft.
    const api = settings.normal.replace('/view/', '/api/view/');
    const original = await page.request.get(api);
    await page.request.put(api, { headers: { origin: settings.origin, 'content-type': 'text/markdown', 'x-document-version': original.headers()['x-document-version'] }, data: '# Remote version' });
    check(responses.filter(r => r.url.includes('/assets/') && r.url.endsWith('.js')).every(r => r.status === 200), 'ESM chunk failed');
    check(errors.length === 0, errors.join('\\n'));
    return { passed: true, checks: 'shipped ESM/CSP, highlighting, hostile Markdown, editing and moves' };
    }
    if (phase === 'recovery') {
      await page.locator('.ProseMirror').waitFor();
      await page.locator('#edit-save').click();
      check(await page.locator('#conflict-panel').isVisible(), 'recovery forgot conflict');
      check(await page.locator('#conflict-remote-preview').inputValue() === '# Remote version', 'wrong reviewed remote version');
      await page.locator('#save-close').click();
      return { passed: true, checks: 'recovered conflict' };
    }
    await page.locator('#edit-save').click();
    await page.locator('#conflict-overwrite').click();
    await page.locator('#save-dialog').waitFor({ state: 'hidden' });
    await page.locator('#more-toggle').click();
    const download = page.waitForEvent('download');
    await page.locator('#download').click();
    check((await download).suggestedFilename() === 'smoke.md', 'Markdown export failed');
    await page.locator('#read-tab').click();
    await page.screenshot({ path: settings.screenshot });
    check(responses.filter(r => r.url.includes('/assets/') && r.url.endsWith('.js')).every(r => r.status === 200), 'ESM chunk failed');
    check(errors.length === 0, errors.join('\\n'));

    // A failed lazy ZIP load must keep the draft available for recovery.
    await page.locator('#edit-toggle').click();
    await page.locator('[data-command="image"]').click();
    await page.locator('#image-upload').setInputFiles(settings.image);
    await page.locator('#image-form').getByRole('button', { name: 'Apply', exact: true }).click();
    await page.locator('#image-dialog').waitFor({ state: 'hidden' });
    await page.route('**' + settings.zipChunk, route => route.abort());
    expectedFailure = true;
    await page.locator('#edit-save').click();
    await page.locator('#save-copy').click();
    await page.locator('#save-error').filter({ hasText: 'Unable to download' }).waitFor();
    check(await page.locator('#save-dialog').isVisible(), 'failed export discarded the draft');

    // The production editor import can fail without breaking Source or export.
    const isolated = await page.context().newPage();
    await isolated.route('**' + settings.editorChunk, route => route.abort());
    await isolated.goto(settings.failure);
    await isolated.locator('#document h1').waitFor();
    await isolated.locator('#edit-toggle').click();
    await isolated.locator('#toast').filter({ hasText: 'Unable to load the editor' }).waitFor();
    await isolated.locator('#source-tab').click();
    check((await isolated.locator('#source').textContent()).includes('Browser smoke'), 'Source broken after lazy failure');
    await isolated.locator('#more-toggle').click();
    const fallbackDownload = isolated.waitForEvent('download');
    await isolated.locator('#download').click();
    check((await fallbackDownload).suggestedFilename() === 'smoke.md', 'download broken after lazy failure');
    await isolated.close();
    return { passed: true, checks: 'shipped ESM/CSP, highlighting, hostile Markdown, moves, recovery, overwrite, Markdown export, ZIP failure, and editor failure' };
  }`;
  opened = true;
  await cli('open', origin, `--config=${config}`);
  async function phase(name) {
    const codePath = resolve(output, `${name}.js`);
    await writeFile(codePath, code.replace('__SMOKE_PHASE__', JSON.stringify(name)));
    const result = await cli('run-code', `--filename=${codePath}`);
    assert.ok(result.result, `Browser phase ${name} did not finish: ${JSON.stringify(result)}`);
    const report = JSON.parse(result.result);
    assert.equal(report.passed, true);
    return report;
  }
  await phase('edit');
  for (let reload = 0; reload < 2; reload++) {
    // Exercise the real close warning through the CLI's dialog API instead of
    // bypassing the application's beforeunload protection in page JavaScript.
    await cli('reload');
    await cli('dialog-accept');
    await phase('recovery');
  }
  console.log(`PASS: ${(await phase('finish')).checks}`);
  console.log(`Browser QA artifacts: ${output}`);
} finally {
  if (opened) await cli('close').catch(() => {});
  server.kill('SIGTERM');
  if (server.exitCode === null) await once(server, 'exit');
}
