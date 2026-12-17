import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { createEditor } from '../src/editor.js';
import { MAX_BYTES } from '../src/markdown.js';
import { Marked } from 'marked';

const template = await readFile(new URL('../src/reader.html', import.meta.url), 'utf8');
const flush = () => new Promise(setImmediate);
function setup(t, { markdown = '# Saved', storage, downloadError, clipboard, loadRich, loadZip } = {}) {
  const dom = new JSDOM(template, { url: 'https://pretty-md.example/view/example' });
  const { window } = dom;
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0 });
  window.TextEncoder = TextEncoder;
  if (clipboard) Object.defineProperty(window.navigator, 'clipboard', { value: clipboard, configurable: true });
  globalThis.window = window; globalThis.document = window.document;
  globalThis.HTMLElement = window.HTMLElement; globalThis.Node = window.Node;
  globalThis.getComputedStyle = window.getComputedStyle;
  globalThis.requestAnimationFrame = fn => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
  window.confirm = () => true;
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); };
  if (storage) Object.defineProperty(window, 'sessionStorage', { value: storage });
  const $ = (id) => window.document.getElementById(id);
  const commits = [], downloads = [], notices = [], drafts = [];
  let detached = false;
  const editor = createEditor({ window,
    onCommit: (doc) => commits.push(doc),
    onDraft: (doc) => drafts.push(doc),
    onMode() {},
    toast: (text) => notices.push(text),
    detach: () => { detached = true; },
    download: async (doc) => { if (downloadError) throw new Error(downloadError); downloads.push(doc); },
    ...(loadRich ? { loadRich } : {}),
    ...(loadZip ? { loadZip } : {}),
  });
  t.after(() => { editor.dispose(); dom.window.close(); });
  const doc = { markdown, filename: 'Notes.md' };
  const type = async (value) => {
    if (!editor.richEditor()) await editor.ensureRich();
    editor.richEditor().commands.setContent(value, { contentType: 'markdown' });
  };
  return { $, window, editor, doc, type, commits, downloads, notices, drafts, detached: () => detached };
}

test('host Save asks every time and writes with the most recent etag', async (t) => {
  const s = setup(t), writes = [];
  s.editor.load(s.doc, { uri: 'host://notes', writable: true, etag: 'v1',
    write: async (value) => { writes.push(value); return { outcome: 'saved', etag: `v${writes.length + 1}` }; },
  });
  await s.editor.setMode(true); await s.type('# First edit');
  s.$('edit-save').click();
  assert.equal(s.$('save-dialog').open, true);
  assert.equal(writes.length, 0);
  s.$('save-original').click(); await flush();
  assert.deepEqual(writes, [{ text: '# First edit', ifMatch: 'v1' }]);
  assert.equal(s.commits.at(-1).markdown, '# First edit');
  assert.equal(s.editor.isDirty(), false);
  assert.equal(s.$('save-dialog').open, false);
  await s.editor.setMode(true); await s.type('# Second edit'); s.$('edit-save').click();
  assert.equal(s.$('save-dialog').open, true);
  s.$('save-original').click(); await flush();
  assert.equal(writes[1].ifMatch, 'v2');
});

test('Save as copy only downloads and keeps the original binding and draft', async (t) => {
  const s = setup(t);
  s.editor.load(s.doc, { uri: 'host://notes', writable: true, etag: 'v1' });
  await s.editor.setMode(true); await s.type('# Downloaded'); s.editor.setMode(false);
  assert.equal(s.$('save-toolbar').hidden, false);
  assert.equal(s.$('edit-save').textContent, 'Save changes');
  s.$('edit-save').click();
  s.$('save-copy').click(); await flush();
  assert.deepEqual(s.downloads, [{ markdown: '# Downloaded', filename: 'Notes.md' }]);
  assert.equal(s.commits.length, 0);
  assert.equal(s.editor.resourceUri(), 'host://notes');
  assert.equal(s.detached(), false);
  assert.equal(s.editor.isDirty(), true);
  assert.equal(s.$('save-dialog').open, false);
  assert.match(s.$('draft-notice').textContent, /Unsaved/);
});

test('read-only files and writable files without etags export without writing', async (t) => {
  for (const resource of [null, { uri: 'host://notes', writable: false, etag: 'v1' }, { uri: 'host://notes', writable: true }]) {
    const s = setup(t);
    s.editor.load(s.doc, resource); await s.editor.setMode(true); await s.type('# Copy');
    s.$('edit-save').click(); s.$('save-copy').click(); await flush();
    assert.equal(s.$('save-dialog').open, false);
    assert.equal(s.downloads[0].markdown, '# Copy');
  }
});

test('Save stops silently retrying on conflict, preserves draft, and offers reload, download, or explicit overwrite', async (t) => {
  const s = setup(t), writes = [];
  const changed = { uri: 'host://notes', writable: true, etag: 'v2',
    write: async (value) => { writes.push(value); return { outcome: 'saved', etag: 'v3' }; },
  };
  s.editor.load(s.doc, { ...changed, etag: 'v1',
    write: async (value) => { writes.push(value); return { outcome: 'conflict', etag: 'v2' }; },
    read: async () => ({ document: { ...s.doc, markdown: '# Changed elsewhere' }, resource: changed }),
  });
  await s.editor.setMode(true); await s.type('# My draft');
  s.$('edit-save').click(); s.$('save-original').click(); await flush();
  assert.equal(writes.length, 1, 'must not silently retry write against newer version');
  assert.equal(s.$('conflict-panel').hidden, false);
  assert.equal(s.$('conflict-remote-preview').value, '# Changed elsewhere');
  assert.equal(s.$('conflict-reload').hidden, false);
  assert.equal(s.$('conflict-overwrite').hidden, false);
  assert.equal(s.editor.isDirty(), true);
  assert.equal(s.editor.richEditor().getMarkdown(), '# My draft');
  assert.equal(s.commits.length, 0);

  // Explicit overwrite writes against the exact reviewed version v2
  s.$('conflict-overwrite').click(); await flush();
  assert.deepEqual(writes[1], { text: '# My draft', ifMatch: 'v2' });
  assert.equal(s.commits.at(-1).markdown, '# My draft');
  assert.equal(s.editor.isDirty(), false);
  assert.equal(s.$('conflict-panel').hidden, true);
});

test('conflict with identical remote content is treated as saved without error', async (t) => {
  const s = setup(t), writes = [];
  const remote = { uri: 'host://notes', writable: true, etag: 'v2', write: async () => ({ outcome: 'saved', etag: 'v3' }) };
  s.editor.load(s.doc, { uri: 'host://notes', writable: true, etag: 'v1',
    write: async (value) => { writes.push(value); return { outcome: 'conflict' }; },
    read: async () => ({ document: { ...s.doc, markdown: '# Same content' }, resource: remote }),
  });
  await s.editor.setMode(true); await s.type('# Same content');
  s.$('edit-save').click(); s.$('save-original').click(); await flush();
  assert.equal(writes.length, 1);
  assert.equal(s.editor.isDirty(), false);
  assert.equal(s.commits.at(-1).markdown, '# Same content');
  assert.equal(s.$('conflict-panel').hidden, true);
});

test('external updates preserve drafts and require explicit reload or overwrite instead of silent write', async (t) => {
  const s = setup(t), writes = [];
  const resource = { uri: 'host://notes', writable: true, etag: 'v1',
    write: async options => { writes.push(options); return { outcome: 'saved', etag: 'v4' }; },
  };
  s.editor.load(s.doc, resource); await s.editor.setMode(true); await s.type('# My draft');
  s.editor.externalUpdate({ ...s.doc, markdown: '# Remote v2' }, { ...resource, etag: 'v2' });
  s.editor.externalUpdate({ ...s.doc, markdown: '# Remote v3' }, { ...resource, etag: 'v3' });
  assert.equal(s.editor.richEditor().getMarkdown(), '# My draft');
  assert.equal(s.commits.length, 0);
  s.$('edit-save').click();
  assert.equal(s.$('conflict-panel').hidden, false);
  assert.equal(s.$('conflict-remote-preview').value, '# Remote v3');
  assert.equal(writes.length, 0);
  // Test Reload latest option
  s.$('conflict-reload').click(); await flush();
  assert.equal(s.commits.at(-1).markdown, '# Remote v3');
  assert.equal(s.editor.isDirty(), false);
  s.editor.externalUpdate({ ...s.doc, markdown: '# Remote v5' }, { ...resource, etag: 'v5' });
  assert.equal(s.commits.at(-1).markdown, '# Remote v5');
});

test('write failures and host size limits preserve the draft and offer export', async (t) => {
  for (const response of [new Error('Permission revoked'), { outcome: 'too-large', maxBytes: 100 }]) {
    const s = setup(t);
    s.editor.load(s.doc, { uri: 'host://notes', writable: true, etag: 'v1', write: async () => {
      if (response instanceof Error) throw response;
      return response;
    } });
    await s.editor.setMode(true); await s.type('# Keep me'); s.$('edit-save').click(); s.$('save-original').click(); await flush();
    assert.equal(s.editor.isDirty(), true);
    assert.equal(s.editor.richEditor().getMarkdown(), '# Keep me');
    assert.equal(s.$('save-error').hidden, false);
    assert.equal(s.commits.length, 0);
    s.$('save-copy').click(); await flush();
    assert.equal(s.downloads[0].markdown, '# Keep me');
  }
});

test('failed exports keep the draft and show errors in the open save dialog', async (t) => {
  const s = setup(t, { downloadError: 'Download refused' });
  s.editor.load(s.doc, { uri: 'host://notes', writable: true, etag: 'v1' });
  await s.editor.setMode(true); await s.type('# Keep me'); s.$('edit-save').click(); s.$('save-copy').click(); await flush();
  assert.equal(s.commits.length, 0);
  assert.equal(s.editor.isDirty(), true);
  assert.match(s.$('save-error').textContent, /Download refused/);
});

test('oversized UTF-8 drafts keep the last valid preview and cannot save', async (t) => {
  const s = setup(t);
  s.editor.load(s.doc); await s.editor.setMode(true);
  await s.type('é'.repeat(MAX_BYTES / 2 + 1));
  await new Promise((resolve) => setTimeout(resolve, 230));
  assert.equal(s.$('edit-save').disabled, true);
  assert.match(s.$('edit-error').textContent, /too large/);
  assert.equal(s.$('inline-editor').textContent.length, MAX_BYTES / 2 + 1);
  assert.equal(s.editor.richEditor().getMarkdown().length, MAX_BYTES / 2 + 1);
  await s.type(''); s.$('edit-save').click(); s.$('save-copy').click(); await flush();
  assert.equal(s.downloads[0].markdown, '');
});

test('recovery restores the matching draft, warns when storage fails, and clears on discard', async (t) => {
  const s = setup(t);
  s.editor.load(s.doc); await s.editor.setMode(true); await s.type('# Recover me');
  const record = s.editor.recovery();
  assert.equal(record.draft, '# Recover me');
  s.editor.load(s.doc);
  await flush();
  assert.equal(s.editor.richEditor().getMarkdown(), '# Recover me');
  assert.equal(s.editor.isEditing(), true);
  s.$('edit-discard').click();
  assert.equal(s.editor.recovery(), null);
  const limited = setup(t, { storage: { getItem: () => null, setItem() { throw new Error('Quota exceeded'); }, removeItem() {} } });
  limited.editor.load(limited.doc); await limited.type('# No storage');
  assert.match(limited.$('recovery-error').textContent, /recovery is unavailable/);
  assert.equal(limited.editor.isDirty(), true);
});

test('recovered host drafts compare against freshly read originals without trusting stored permissions', async (t) => {
  const s = setup(t);
  s.editor.load(s.doc, { uri: 'host://notes', writable: true, etag: 'v1' }); await s.type('# Recover');
  s.editor.load({ ...s.doc, markdown: '# New original' }, { uri: 'host://notes', writable: false, etag: 'v2' });
  await flush();
  s.$('edit-save').click();
  assert.equal(s.editor.richEditor().getMarkdown(), '# Recover');
  assert.equal(s.$('save-dialog').open, true);
  assert.equal(s.$('save-original').disabled, true);
});

test('close warnings and replacement guards protect edits, including pending writes', async (t) => {
  const s = setup(t);
  let finish;
  s.editor.load(s.doc, { uri: 'host://notes', writable: true, etag: 'v1', write: () => new Promise((resolve) => { finish = resolve; }) });
  await s.editor.setMode(true); await s.type('# Pending');
  const event = new s.window.Event('beforeunload', { cancelable: true });
  s.window.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  s.window.confirm = () => false;
  assert.equal(s.editor.confirmReplace(), false);
  s.$('edit-save').click(); s.$('save-original').click();
  assert.equal(s.editor.richEditor().isEditable, false);
  assert.equal(s.editor.confirmReplace(), false);
  finish({ outcome: 'saved', etag: 'v2' }); await flush();
  assert.equal(s.editor.isDirty(), false);
});

test('editing a CRLF document preserves its line endings in the exported source', async (t) => {
  const s = setup(t, { markdown: '# Saved\r\n\r\nBody\r\n' });
  s.editor.load(s.doc); await s.editor.setMode(true);
  const e = s.editor.richEditor(); e.commands.insertContentAt({ from: 8, to: 12 }, 'Changed');
  s.$('edit-save').click(); s.$('save-copy').click(); await flush();
  assert.equal(s.downloads[0].markdown, '# Saved\r\n\r\nChanged\r\n');
});

test('no-op is byte exact; changing one root preserves other roots and mixed newlines', async (t) => {
  const markdown = '# Title\r\n\r\nUntouched  **bold**\n\n<!-- private comment -->\r\n\r\nChange me\r\n\r\n[ref]: https://example.com\n';
  const s = setup(t, { markdown }); s.editor.load(s.doc);
  await s.editor.setMode(true); s.editor.setMode(false);
  assert.equal(s.editor.isDirty(), false);
  const e = s.editor.richEditor();
  let position;
  e.state.doc.descendants((node, pos) => { if (node.isText && node.text === 'Change me') position = pos; });
  e.commands.insertContentAt({ from: position, to: position + 9 }, 'Changed');
  const draft = s.editor.recovery().draft;
  assert.equal(draft, markdown.replace('Change me', 'Changed'));
  e.commands.undo();
  assert.equal(s.editor.isDirty(), false);
});

test('table cell edits serialize as GFM and keep surrounding source', async (t) => {
  const s = setup(t, { markdown: '# Keep  spacing\n\n| A | B |\n| --- | --- |\n| old | value |\n\n<!-- keep -->\n' });
  s.editor.load(s.doc);
  await s.editor.ensureRich();
  const e = s.editor.richEditor(); let position;
  e.state.doc.descendants((node, pos) => { if (node.isText && node.text === 'old') position = pos; });
  e.commands.insertContentAt({ from: position, to: position + 3 }, 'new');
  const draft = s.editor.recovery().draft;
  assert.ok(draft.startsWith('# Keep  spacing\n\n'));
  assert.match(draft, /\| new\s*\| value/);
  assert.ok(draft.endsWith('<!-- keep -->\n'));
});

test('uploaded images export only referenced assets in a portable ZIP and block host writes', async (t) => {
  const { unzipSync, strFromU8 } = await import('fflate');
  const s = setup(t); s.editor.load(s.doc, { uri: 'host://notes', writable: true, etag: 'v1' });
  await s.editor.setMode(true);
  s.window.document.querySelector('[data-command="image"]').click();
  const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const file = { type: 'image/png', size: bytes.length, arrayBuffer: async () => bytes.buffer };
  Object.defineProperty(s.$('image-upload'), 'files', { value: [file] });
  s.$('image-alt').value = 'Uploaded';
  s.$('image-form').dispatchEvent(new s.window.Event('submit', { cancelable: true })); await flush();
  assert.equal(s.$('image-dialog').open, false);
  assert.ok(s.$('inline-editor').querySelector('img[src^="data:image/png"]'));
  s.$('edit-save').click();
  assert.equal(s.$('save-original').disabled, true);
  s.$('save-copy').click(); await flush();
  assert.equal(s.downloads[0].mimeType, 'application/zip');
  const files = unzipSync(s.downloads[0].bytes);
  const paths = Object.keys(files);
  assert.equal(paths.length, 2);
  const path = paths.find(p => p.startsWith('images/'));
  assert.match(strFromU8(files['Notes.md']), new RegExp(path));
  assert.deepEqual(files[path], bytes);
});

test('simultaneous conflicts refresh reviewed version on each explicit overwrite attempt and never retry silently', async (t) => {
  const s = setup(t); let count = 0;
  const resource = { uri: 'host://notes', writable: true, etag: 'v1',
    write: async () => { count++; return { outcome: 'conflict' }; },
    read: async () => ({ document: { ...s.doc, markdown: `# Remote v${count + 1}` }, resource: { ...resource, etag: `v${count + 1}` } }),
  };
  s.editor.load(s.doc, resource); await s.type('# Keep this draft');
  s.$('edit-save').click(); s.$('save-original').click(); await flush();
  assert.equal(count, 1);
  assert.equal(s.editor.isDirty(), true);
  assert.equal(s.editor.richEditor().getMarkdown(), '# Keep this draft');
  assert.equal(s.$('conflict-panel').hidden, false);
  assert.equal(s.$('conflict-remote-preview').value, '# Remote v2');
  assert.equal(s.commits.length, 0);
  // User downloads draft safely without overwriting
  s.$('save-copy').click(); await flush();
  assert.equal(s.downloads[0].markdown, '# Keep this draft');
});

test('conflict disables overwrite when original permissions are revoked', async (t) => {
  const s = setup(t); let writes = 0;
  const resource = { uri: 'host://notes', writable: true, etag: 'v1',
    write: async () => { writes++; return { outcome: 'conflict' }; },
    read: async () => ({ document: { ...s.doc, markdown: '# New original' }, resource: { ...resource, writable: false, etag: 'v2' } }),
  };
  s.editor.load(s.doc, resource); await s.type('# Draft'); s.$('edit-save').click(); s.$('save-original').click(); await flush();
  assert.equal(writes, 1); assert.equal(s.editor.isDirty(), true);
  assert.equal(s.$('conflict-panel').hidden, false);
  assert.equal(s.$('conflict-overwrite').disabled, true);
  assert.match(s.$('save-error').textContent, /no longer writable/);
});

test('block reordering moves headings alone by default and full sections in Move section mode in one undoable transaction', async (t) => {
  const markdown = [
    '# Plan',
    '',
    '## Section A',
    '',
    'Para A  **exact**',
    '',
    '### Sub A1',
    '',
    '- item 1',
    '- item 2',
    '',
    '## Section B',
    '',
    '| Col1 | Col2 |',
    '| --- | --- |',
    '| x | y |',
    '',
    '```js',
    'const ok = 1;',
    '```',
    '',
    '<!-- protected note -->',
  ].join('\n');
  const s = setup(t, { markdown });
  s.editor.load(s.doc);
  await s.editor.setMode(true);
  const rich = s.editor.richDocument();
  const e = rich.editor;

  // Move heading "## Section A" alone down (default mode = block): moves ONLY heading past Para A
  assert.equal(rich.moveBlockOrSection(1, 1, 'block'), true);
  assert.equal(
    s.editor.draftMarkdown(),
    '# Plan\n\nPara A  **exact**\n\n## Section A\n\n### Sub A1\n\n- item 1\n- item 2\n\n## Section B\n\n| Col1 | Col2 |\n| --- | --- |\n| x | y |\n\n```js\nconst ok = 1;\n```\n\n<!-- protected note -->',
  );
  // Single undo restores byte-exact original (including missing final newline and double space!)
  e.commands.undo();
  assert.equal(s.editor.draftMarkdown(), markdown);
  assert.equal(s.editor.isDirty(), false);

  // Move section "## Section B" (includes table, code block, protected block) up above "## Section A"
  const sectionBIdx = 5;
  assert.equal(rich.moveBlockOrSection(sectionBIdx, -1, 'section'), true);
  const reordered = s.editor.draftMarkdown();
  assert.equal(
    reordered,
    '# Plan\n\n## Section B\n\n| Col1 | Col2 |\n| --- | --- |\n| x | y |\n\n```js\nconst ok = 1;\n```\n\n<!-- protected note -->\n\n## Section A\n\nPara A  **exact**\n\n### Sub A1\n\n- item 1\n- item 2',
  );
  // Single undo restores exact original; redo reapplies exact move
  e.commands.undo();
  assert.equal(s.editor.draftMarkdown(), markdown);
  assert.equal(s.editor.isDirty(), false);
  e.commands.redo();
  assert.equal(s.editor.draftMarkdown(), reordered);
});

test('block reordering preserves CRLF, missing final newlines, duplicate headings, protected blocks, and Escape cancels drag', async (t) => {
  const markdown = '## Repeat\r\n\r\nFirst body\r\n\r\n## Repeat\r\n\r\n<!-- raw html -->';
  const s = setup(t, { markdown });
  s.editor.load(s.doc);
  await s.editor.setMode(true);
  const rich = s.editor.richDocument();

  // Move protected block (last block, index 3) up above second "## Repeat" (index 2)
  assert.equal(rich.moveBlockOrSection(3, -1, 'block'), true);
  assert.equal(s.editor.draftMarkdown(), '## Repeat\r\n\r\nFirst body\r\n\r\n<!-- raw html -->\r\n\r\n## Repeat');

  // Undo restores exact CRLF without trailing newline
  rich.editor.commands.undo();
  assert.equal(s.editor.draftMarkdown(), markdown);

  // Tap-friendly toolbar buttons move active block and toggle Move section on headings
  assert.equal(s.$('move-section-toggle').hidden, false, 'cursor starts on heading so Move section is visible');
  s.$('move-section-toggle').click();
  assert.equal(s.$('move-section-toggle').getAttribute('aria-pressed'), 'true');
  s.$('move-block-down').click();
  assert.equal(s.editor.draftMarkdown(), '## Repeat\r\n\r\n<!-- raw html -->\r\n\r\n## Repeat\r\n\r\nFirst body');

  // Escape cancels an in-progress pointer drag without changing the document
  const beforeDrag = s.editor.draftMarkdown();
  const dragHandle = s.$('editor-canvas').querySelector('.drag-handle');
  dragHandle.dispatchEvent(new s.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientY: 10 }));
  assert.equal(rich.handles.isDragging(), true);
  s.window.document.dispatchEvent(new s.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(rich.handles.isDragging(), false);
  assert.equal(s.editor.draftMarkdown(), beforeDrag);
});

test('Copy revision prompt saves pending edits, snapshots exact version, copies prompt, and falls back to dialog on clipboard error', async (t) => {
  const copied = [];
  const writes = [];
  const snapshots = [];
  let clipboardFail = false;
  const s = setup(t, {
    clipboard: {
      writeText: async (text) => {
        if (clipboardFail) throw new Error('Clipboard denied');
        copied.push(text);
      },
    },
  });
  const resource = {
    uri: '/api/view/a',
    writable: true,
    etag: '"v1"',
    write: async (opts) => { writes.push(opts); return { outcome: 'saved', etag: '"v2"' }; },
    createRevision: async (opts) => { snapshots.push(opts); return { code: 'pmr_0123456789abcdef0123456789abcdef', filename: 'Notes.md' }; },
  };
  s.editor.load(s.doc, resource);
  assert.equal(s.$('copy-revision-prompt').hidden, false);
  await s.editor.setMode(true);
  await s.type('# Reordered plan');

  const prompt = await s.editor.copyRevisionPrompt();
  assert.deepEqual(writes, [{ text: '# Reordered plan', ifMatch: '"v1"' }]);
  assert.deepEqual(snapshots, [{ ifMatch: '"v2"' }]);
  assert.equal(copied.length, 1);
  assert.equal(prompt, copied[0]);
  assert.match(prompt, /pmr_0123456789abcdef0123456789abcdef/);
  assert.match(prompt, /pretty_md_get_revision/);
  assert.match(prompt, /do not .*start implementation/i);
  assert.doesNotMatch(s.notices.at(-1), /delivered/i);

  // When clipboard fails, show fallback dialog with exact prompt
  clipboardFail = true;
  const fallbackPrompt = await s.editor.copyRevisionPrompt();
  assert.equal(s.$('revision-prompt-dialog').open, true);
  assert.equal(s.$('revision-prompt-text').value, fallbackPrompt);

  // Anonymous / non-owner hides revision prompt while keeping copy/download available
  s.editor.load(s.doc, { uri: '/api/view/a', writable: false, etag: '"v2"', createRevision: async () => ({}) });
  assert.equal(s.$('copy-revision-prompt').hidden, true);
});

test('lazy editor and ZIP module load failures degrade gracefully without breaking reading or drafts', async (t) => {
  const s = setup(t, { loadRich: async () => { throw new Error('Offline chunk'); } });
  s.editor.load(s.doc);
  const entered = await s.editor.setMode(true);
  assert.equal(entered, false);
  assert.equal(s.editor.isEditing(), false);
  assert.match(s.notices.at(-1), /Reading, Source, copy, and download remain available/);
  // Download still works without Tiptap
  await s.editor.download();
  assert.equal(s.downloads[0].markdown, '# Saved');
});

test('moving an unterminated fence closes it at the new boundary without consuming following blocks', async (t) => {
  for (const newline of ['\n', '\r\n']) {
    const markdown = ['# Heading', '', '~~~~js', 'const a = 1;'].join(newline);
    const s = setup(t, { markdown });
    s.editor.load(s.doc); await s.editor.setMode(true);
    const rich = s.editor.richDocument();
    rich.moveBlockOrSection(1, -1);
    const moved = s.editor.draftMarkdown();
    const tokens = new Marked().lexer(moved).filter(token => token.type !== 'space');
    assert.deepEqual(tokens.map(token => token.type), ['code', 'heading']);
    assert.equal(tokens[0].text, 'const a = 1;');
    assert.equal(tokens[1].text, 'Heading');
    assert.equal(moved.endsWith(newline), false);
    if (newline === '\r\n') assert.equal(moved.replaceAll('\r\n', '').includes('\n'), false);
    rich.editor.commands.undo();
    assert.equal(s.editor.draftMarkdown(), markdown);
    rich.editor.commands.redo();
    assert.equal(s.editor.draftMarkdown(), moved);
  }
});

test('adjacent lists remain separate units through a move, save, and editor reload', async (t) => {
  for (const items of [['- first', '- second'], ['1. first', '1. second'], ['- [ ] first', '- [x] second']]) {
    const markdown = `${items[0]}\n\n# Divider\n\n${items[1]}`;
    const s = setup(t, { markdown });
    s.editor.load(s.doc); await s.editor.setMode(true);
    s.editor.richDocument().moveBlockOrSection(1, 1);
    const moved = s.editor.draftMarkdown();
    const tokens = new Marked().lexer(moved).filter(token => !['space', 'html'].includes(token.type));
    assert.deepEqual(tokens.map(token => token.type), ['list', 'list', 'heading']);
    assert.equal(tokens[0].items.length, 1);
    assert.equal(tokens[1].items.length, 1);
    s.editor.load({ ...s.doc, markdown: moved }); await s.editor.setMode(true);
    assert.equal(s.editor.richEditor().state.doc.childCount, 3, 'separator must not add an editor block');
    assert.equal(s.editor.draftMarkdown(), moved);
  }
});

test('closing a moved EOF fence preserves trailing code whitespace', async (t) => {
  const markdown = '# Heading\r\n\r\n```js\r\nconst a = 1;\r\n\r\n  ';
  const lexer = new Marked();
  const code = lexer.lexer(markdown).find(token => token.type === 'code').text;
  const s = setup(t, { markdown });
  s.editor.load(s.doc); await s.editor.setMode(true);
  s.editor.richDocument().moveBlockOrSection(1, -1);
  const moved = lexer.lexer(s.editor.draftMarkdown());
  assert.equal(moved.find(token => token.type === 'code').text, code);
  assert.equal(moved.at(-1).type, 'heading');
  s.editor.richEditor().commands.undo();
  assert.equal(s.editor.draftMarkdown(), markdown);
});

test('moving fence-like paragraph text does not invent a closing code fence', async (t) => {
  const s = setup(t, { markdown: '# Heading\n\n```a`b' });
  s.editor.load(s.doc); await s.editor.setMode(true);
  s.editor.richDocument().moveBlockOrSection(1, -1);
  assert.equal(s.editor.draftMarkdown(), '```a`b\n\n# Heading');
});

test('recovered conflicts survive repeated reloads and exports until explicit resolution', async (t) => {
  const s = setup(t); const writes = [];
  const original = { uri: 'host://notes', writable: true, etag: 'v1' };
  const remote = { ...s.doc, markdown: '# Remote changes' };
  const fresh = { ...original, etag: 'v2', write: async opts => { writes.push(opts); return { outcome: 'saved', etag: 'v3' }; } };
  s.editor.load(s.doc, original); await s.type('# My draft');
  for (let reload = 0; reload < 3; reload++) {
    s.editor.load(remote, fresh); await flush();
    assert.equal(s.editor.hasConflict(), true);
    assert.equal(s.editor.recovery().saved.markdown, s.doc.markdown);
    s.$('edit-save').click();
    assert.equal(s.$('save-original').hidden, true);
    assert.equal(s.$('conflict-remote-preview').value, remote.markdown);
    s.$('save-copy').click(); await flush();
    assert.equal(s.downloads.at(-1).markdown, '# My draft');
    assert.equal(writes.length, 0);
  }
  s.$('edit-save').click(); s.$('conflict-overwrite').click(); await flush();
  assert.deepEqual(writes, [{ text: '# My draft', ifMatch: 'v2' }]);
  assert.equal(s.editor.recovery(), null);
  assert.equal(s.editor.hasConflict(), false);
});

test('moving an EOF-terminated HTML block cannot consume the following heading', async (t) => {
  for (const raw of ['<!-- unfinished comment', '<pre>unfinished raw block', '<script>untrusted text', '<?unfinished', '<![CDATA[unfinished', '<!DOCTYPE unfinished']) {
    const s = setup(t, { markdown: `# Heading\n\n${raw}` });
    s.editor.load(s.doc); await s.editor.setMode(true);
    s.editor.richDocument().moveBlockOrSection(1, -1);
    const tokens = new Marked().lexer(s.editor.draftMarkdown()).filter(token => token.type !== 'space');
    assert.equal(tokens.at(-1).type, 'heading', raw);
    assert.equal(tokens.at(-1).text, 'Heading', raw);
    s.editor.richEditor().commands.undo();
    assert.equal(s.editor.draftMarkdown(), s.doc.markdown);
  }
});

test('recovery clears when the freshly read remote already contains the exact draft', async (t) => {
  const s = setup(t);
  const resource = { uri: 'host://notes', writable: true, etag: 'v1' };
  s.editor.load(s.doc, resource); await s.type('# Already saved');
  s.editor.load({ ...s.doc, markdown: '# Already saved' }, { ...resource, etag: 'v2' });
  assert.equal(s.editor.hasConflict(), false);
  assert.equal(s.editor.isDirty(), false);
  assert.equal(s.editor.recovery(), null);
});
