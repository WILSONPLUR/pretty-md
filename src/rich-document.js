import { Editor, Extension, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { TableKit } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Image from '@tiptap/extension-image';
import { Marked } from 'marked';
import { renderMarkdown } from './markdown.js';
import { BlockReorder, attachBlockHandles, moveBlockOrSection, moveTopLevelRange, getSectionRange } from './block-reorder.js';

const marked = new Marked();
const BLOCK_BOUNDARY = '<!-- pretty-md:block-boundary -->';

const RootIdentity = Extension.create({
  name: 'sourceIdentity',
  addGlobalAttributes() {
    return [{
      types: ['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'taskList', 'codeBlock', 'horizontalRule', 'table', 'protectedBlock'],
      attributes: { sourceId: { default: null, rendered: false } },
    }];
  },
});

const Protected = Node.create({
  name: 'protectedBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({ raw: { default: '' } }),
  parseHTML: () => [],
  renderHTML: () => ['div', { class: 'protected-block', contenteditable: 'false' }, 'Source preserved · unsupported Markdown'],
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.className = 'protected-block';
      dom.contentEditable = 'false';
      dom.title = 'Protected source: preserved unchanged';
      dom.append(renderMarkdown(node.attrs.raw).fragment);
      if (!dom.textContent.trim()) dom.textContent = 'Protected Markdown source';
      return { dom };
    };
  },
});

const SafeImage = Image.extend({
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('span');
      dom.className = 'image-link editable-image';
      dom.textContent = `Image: ${node.attrs.alt || 'embedded image'} · select to replace`;
      return { dom };
    };
  },
}).configure({ inline: true, allowBase64: false });

function splitTrailingBreaks(raw) {
  const match = raw.match(/(?:\r?\n[ \t]*)+$/);
  if (!match) return { body: raw, after: '' };
  return { body: raw.slice(0, raw.length - match[0].length), after: match[0] };
}

// An EOF-terminated block must be closed when a move gives it a successor.
function closeOpenBlock(body, newline, after = '') {
  const close = delimiter => {
    const raw = body + after;
    return raw + (raw.endsWith('\n') ? '' : newline) + delimiter;
  };
  const lines = body.split(/\r?\n/);
  const fence = lines[0].match(/^ {0,3}(`{3,}|~{3,})/);
  const token = marked.lexer(body)[0];
  if (fence && token?.type === 'code') {
    const delimiter = fence[1];
    const closing = new RegExp(`^ {0,3}${delimiter[0]}{${delimiter.length},}[ \\t]*$`);
    if (!lines.slice(1).some(line => closing.test(line))) return close(delimiter);
  }
  if (token?.type !== 'html') return body;
  const rawTag = body.match(/^ {0,3}<(script|pre|style|textarea)(?:\s|>|$)/i)?.[1];
  if (rawTag && !new RegExp(`</${rawTag}\\s*>`, 'i').test(body)) return close(`</${rawTag}>`);
  for (const [start, end] of [['<!--', '-->'], ['<?', '?>'], ['<![CDATA[', ']]>']]) {
    if (body.trimStart().startsWith(start) && !body.includes(end)) return close(end);
  }
  if (/^ {0,3}<![A-Z]/.test(body) && !body.includes('>')) return close('>');
  return body;
}

function movedSeparator(left, right, newline) {
  const gap = newline + newline;
  const count = text => marked.lexer(text).filter(token => token.type !== 'space').length;
  // Blank lines alone do not separate lists with the same marker, or a list
  // followed by indented code. An inert comment preserves the block boundary.
  return count(left + gap + right) < count(left) + count(right)
    ? gap + BLOCK_BOUNDARY + gap
    : gap;
}

// Keep raw spans for untouched roots. IDs survive transactions, reorders, splits and undo.
// A repeated ID (for example after a split) can reuse its raw span only once.
export function createRichDocument({ element, handleContainer = element, markdown, onChange, onSelection, onBlockState, scrollArea = null, assets = {} }) {
  const ledger = new Map();
  let sequence = 0;
  let handles = null;
  let trailing = '';
  let original = '';
  let initial = '';
  let originalCount = 0;

  const editor = new Editor({
    injectCSS: false,
    element,
    extensions: [
      StarterKit.configure({ trailingNode: false, link: { openOnClick: false } }),
      Markdown,
      TableKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      SafeImage.extend({
        addNodeView() {
          return ({ node }) => {
            const dom = document.createElement('span');
            dom.className = 'image-link editable-image';
            const asset = assets[node.attrs.src];
            if (asset && /^image\/(png|jpeg|gif|webp)$/.test(asset.type)) {
              const img = document.createElement('img');
              img.src = `data:${asset.type};base64,${asset.data}`;
              img.alt = node.attrs.alt || '';
              dom.append(img);
            } else {
              dom.textContent = `Image: ${node.attrs.alt || 'embedded image'} · select to replace`;
            }
            return { dom };
          };
        },
      }),
      RootIdentity,
      Protected,
      BlockReorder.configure({
        isSectionMode: () => Boolean(handles?.isSectionMode()),
      }),
    ],
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    editorProps: { attributes: { class: 'prose inline-document', 'aria-label': 'Edit document', role: 'textbox', 'aria-multiline': 'true' } },
    onUpdate: () => onChange(serialize()),
    onSelectionUpdate: () => onSelection?.(editor),
  });

  function load(source) {
    ledger.clear();
    const tokens = marked.lexer(source, { gfm: true });
    // marked normalizes line endings, so map token spans back to original bytes.
    const offsets = [0];
    for (let i = 0; i < source.length; i++) {
      if (source[i] === '\r' && source[i + 1] === '\n') i++;
      offsets.push(i + 1);
    }
    let cursor = 0;
    const definitions = tokens.filter((t) => t.type === 'def').map((t) => t.raw).join('\n');
    const nodes = [];
    let prefix = '';
    for (const token of tokens) {
      const raw = source.slice(offsets[cursor], offsets[cursor + token.raw.length]);
      cursor += token.raw.length;
      if (token.type === 'space' || (token.type === 'html' && token.raw.trim() === BLOCK_BOUNDARY)) { prefix += raw; continue; }
      let parsed;
      if (['html', 'def'].includes(token.type) || /<\/?[A-Za-z][^>]*>/.test(token.raw)) parsed = [{ type: 'protectedBlock', attrs: { raw } }];
      else {
        try { parsed = editor.markdown.parse(token.raw.trimEnd() + (definitions ? `\n\n${definitions}` : '')).content; } catch {}
      }
      while (parsed?.length > 1 && parsed.at(-1).type === 'paragraph' && !parsed.at(-1).content?.length) parsed.pop();
      if (!parsed?.length) parsed = [{ type: 'protectedBlock', attrs: { raw } }];
      // Parsing one raw root into several roots is kept opaque rather than losing bytes.
      if (parsed.length !== 1) parsed = [{ type: 'protectedBlock', attrs: { raw } }];
      const node = parsed[0];
      const id = `source-${++sequence}`;
      node.attrs = { ...node.attrs, sourceId: id };
      const { body, after } = splitTrailingBreaks(raw);
      ledger.set(id, { json: JSON.stringify(node), raw, body, after, prefix, originalIndex: nodes.length });
      nodes.push(node);
      prefix = '';
    }
    trailing = prefix;
    original = source;
    originalCount = nodes.length;
    editor.chain().setContent({ type: 'doc', content: nodes.length ? nodes : [{ type: 'paragraph' }] }, { emitUpdate: false }).setMeta('addToHistory', false).run();
    if (editor.state.doc.content.size >= 1) {
      editor.chain().setTextSelection(1).setMeta('addToHistory', false).run();
    }
    for (const node of editor.getJSON().content || []) {
      const entry = ledger.get(node.attrs?.sourceId);
      if (entry) entry.json = JSON.stringify(node);
    }
    initial = JSON.stringify(editor.getJSON());
    handles?.sync();
  }

  function serialize() {
    const json = editor.getJSON();
    if (JSON.stringify(json) === initial) return original;
    const nodes = json.content || [];
    if (!nodes.length) return '';
    if (nodes.length === 1 && nodes[0].type === 'paragraph' && !nodes[0].content?.length && !ledger.has(nodes[0].attrs?.sourceId)) {
      return '';
    }
    const newline = original.includes('\r\n') ? '\r\n' : '\n';
    const finalNewline = original.match(/\r?\n$/)?.[0] || '';
    const used = new Set();
    const resolved = nodes.map((node) => {
      const id = node.attrs?.sourceId;
      const entry = id && !used.has(id) ? ledger.get(id) : null;
      if (entry) used.add(id);
      const untouched = Boolean(entry && JSON.stringify(node) === entry.json);
      let body;
      if (untouched) {
        body = entry.body;
      } else {
        const raw = node.type === 'protectedBlock' ? node.attrs.raw : editor.markdown.serialize({ type: 'doc', content: [node] });
        body = splitTrailingBreaks(raw.replace(/\r?\n/g, newline)).body;
      }
      return { entry, body, untouched };
    });

    if (resolved.length === 1 && resolved[0].body === '' && !resolved[0].entry) return '';

    let output = '';
    if (resolved[0].entry?.originalIndex === 0) output += resolved[0].entry.prefix;
    for (let i = 0; i < resolved.length; i++) {
      const cur = resolved[i];
      if (i < resolved.length - 1) {
        const next = resolved[i + 1];
        if (cur.entry && next.entry && next.entry.originalIndex === cur.entry.originalIndex + 1) {
          output += cur.body + cur.entry.after + next.entry.prefix;
        } else {
          const body = closeOpenBlock(cur.body, newline, cur.untouched ? cur.entry.after : '');
          output += body + movedSeparator(body, next.body, newline);
        }
      } else if (cur.entry && cur.entry.originalIndex === originalCount - 1) {
        output += cur.body + cur.entry.after + trailing;
      } else {
        output += cur.body + finalNewline;
      }
    }
    return output;
  }

  load(markdown);
  handles = attachBlockHandles({
    editor,
    container: handleContainer,
    scrollArea,
    onStateChange: onBlockState,
  });

  return {
    editor,
    handles,
    load,
    serialize,
    moveBlockOrSection: (index, direction, mode) => moveBlockOrSection(editor, index, direction, mode),
    moveTopLevelRange: (startIndex, endIndex, targetIndex) => moveTopLevelRange(editor, startIndex, endIndex, targetIndex),
    getSectionRange: (index) => getSectionRange(editor.state.doc, index),
    destroy() {
      handles?.destroy();
      handles = null;
      editor.destroy();
    },
  };
}
