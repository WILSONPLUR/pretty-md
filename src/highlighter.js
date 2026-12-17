import hljs from 'highlight.js/lib/core';

const LANGUAGE_LOADERS = {
  javascript: () => import('highlight.js/lib/languages/javascript'),
  typescript: () => import('highlight.js/lib/languages/typescript'),
  python: () => import('highlight.js/lib/languages/python'),
  json: () => import('highlight.js/lib/languages/json'),
  bash: () => import('highlight.js/lib/languages/bash'),
  yaml: () => import('highlight.js/lib/languages/yaml'),
  css: () => import('highlight.js/lib/languages/css'),
  xml: () => import('highlight.js/lib/languages/xml'),
  sql: () => import('highlight.js/lib/languages/sql'),
  dart: () => import('highlight.js/lib/languages/dart'),
  diff: () => import('highlight.js/lib/languages/diff'),
};

const ALIASES = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  jsonc: 'json',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  html: 'xml',
  htm: 'xml',
  xhtml: 'xml',
  svg: 'xml',
  patch: 'diff',
};

const loading = new Map();

export function resolveLanguage(name) {
  if (typeof name !== 'string') return null;
  const key = name.trim().toLowerCase();
  const canonical = ALIASES[key] || key;
  return LANGUAGE_LOADERS[canonical] ? canonical : null;
}

export async function ensureLanguages(names) {
  const unique = new Set();
  for (const name of names) {
    const canonical = resolveLanguage(name);
    if (canonical) unique.add(canonical);
  }
  await Promise.all([...unique].map(async (lang) => {
    if (hljs.getLanguage(lang)) return;
    if (!loading.has(lang)) {
      loading.set(lang, LANGUAGE_LOADERS[lang]().then((mod) => {
        hljs.registerLanguage(lang, mod.default || mod);
      }));
    }
    await loading.get(lang);
  }));
}

export function highlightCode(raw, language) {
  const canonical = resolveLanguage(language);
  if (!canonical || !hljs.getLanguage(canonical)) return null;
  return hljs.highlight(raw, { language: canonical, ignoreIllegals: true }).value;
}
