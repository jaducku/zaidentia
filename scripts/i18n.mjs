#!/usr/bin/env node
/**
 * Translation coverage check (ADR-0027).
 *
 *   node scripts/i18n.mjs check              every scope: untranslated text and missing English
 *   node scripts/i18n.mjs missing <scope>    missing message ids of one scope as JSON (for translators)
 *   node scripts/i18n.mjs literals <file..>  Korean text in these files that is not marked for translation
 *
 * Korean is the source language and its text is the message id. Korean text in product code
 * must be translatable: `t`/`tx()` templates, `tr()`/`msg()` arguments, `localized({...})`
 * values, `.describe()` texts, zod messages and `defineTool` titles/descriptions. Anything else
 * is reported, unless the line (or the one above) says `i18n-ignore` or the file starts with
 * `i18n-ignore-file` (data that is not shown as product text, e.g. demo records).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const CONTEXT = '\u0004';

/** Where each app's text lives and which catalogs translate it. */
export const SCOPES = {
  shared: {
    sources: ['packages/shared/src'],
    catalogs: ['packages/shared/src/i18n/en.ts'],
  },
  ui: {
    sources: ['packages/ui/src'],
    catalogs: ['packages/shared/src/i18n/en.ts', 'packages/ui/src/i18n'],
  },
  server: {
    sources: ['apps/server/src'],
    exclude: [
      'apps/server/src/demo/',
      'apps/server/src/demo-bom.ts',
      '/library.ts',
      'apps/server/src/i18n/content',
    ],
    catalogs: ['packages/shared/src/i18n/en.ts', 'apps/server/src/i18n/en'],
  },
  /** Seeded libraries and demo data, stored in the installation's language (`i18n/content.ts`). */
  content: {
    sources: [
      'apps/server/src/demo',
      'apps/server/src/demo-bom.ts',
      'apps/server/src/modules/contracts/library.ts',
      'apps/server/src/modules/evaluation/library.ts',
      'apps/server/src/modules/risk/library.ts',
    ],
    catalogs: ['apps/server/src/i18n/content/en'],
  },
  'mcp-ui': {
    sources: ['apps/mcp-ui/src'],
    catalogs: ['packages/shared/src/i18n/en.ts', 'apps/mcp-ui/src/i18n/en'],
  },
  portal: {
    sources: ['apps/portal/src'],
    catalogs: ['packages/shared/src/i18n/en.ts', 'packages/ui/src/i18n', 'apps/portal/src/i18n'],
  },
  console: {
    sources: ['apps/console/src'],
    catalogs: ['packages/shared/src/i18n/en.ts', 'packages/ui/src/i18n', 'apps/console/src/i18n'],
  },
};

/** zod methods whose string argument (or `{ message | error }`) is an issue message. */
const ZOD_MESSAGE_METHODS = new Set([
  'min',
  'max',
  'length',
  'regex',
  'refine',
  'superRefine',
  'email',
  'url',
  'uuid',
  'int',
  'positive',
  'nonnegative',
  'negative',
  'nonpositive',
  'gt',
  'gte',
  'lt',
  'lte',
  'multipleOf',
  'nonempty',
  'startsWith',
  'endsWith',
  'includes',
  'date',
  'datetime',
  'time',
  'iso',
  'enum',
  'literal',
  'string',
  'number',
  'boolean',
  'array',
  'object',
  'trim',
  'check',
  'safe',
  'finite',
  'step',
]);

function walkFiles(dir, out = []) {
  if (/\.(ts|tsx)$/.test(dir)) {
    try {
      if (statSync(dir).isFile()) out.push(dir);
    } catch {}
    return out;
  }
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkFiles(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith('.d.ts'))
      out.push(p);
  }
  return out;
}

function parse(file) {
  const text = readFileSync(file, 'utf8');
  return ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function templateId(node) {
  if (ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  let id = node.head.text;
  node.templateSpans.forEach((span, i) => {
    id += `{${i}}${span.literal.text}`;
  });
  return id;
}

function literalText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return templateId(node);
  if (ts.isJsxText(node)) return node.text;
  return null;
}

function calleeName(call) {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return null;
}

function isTranslationTag(tag) {
  if (ts.isIdentifier(tag)) return tag.text === 't';
  return ts.isCallExpression(tag) && ts.isIdentifier(tag.expression) && tag.expression.text === 'tx';
}

function tagContext(tag) {
  if (ts.isCallExpression(tag)) {
    const arg = tag.arguments[0];
    if (arg && ts.isStringLiteralLike(arg)) return arg.text;
  }
  return null;
}

/**
 * Message ids a file uses, and its Korean text that is not marked for translation.
 * Each entry: { id, line }.
 */
export function scanFile(file) {
  const sf = parse(file);
  const source = sf.text;
  const lines = source.split('\n');
  const ignoredFile = /i18n-ignore-file/.test(source.slice(0, 2000));
  const ids = [];
  const untranslated = [];
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
  const ignored = (node) => {
    const line = lineOf(node);
    return /i18n-ignore/.test(lines[line] ?? '') || /i18n-ignore/.test(lines[line - 1] ?? '');
  };

  /** Why a Korean literal is translatable, or null. */
  function marked(node) {
    let child = node;
    let parent = node.parent;
    // Parenthesized / `as const` / satisfies wrappers.
    while (
      parent &&
      (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent))
    ) {
      child = parent;
      parent = parent.parent;
    }
    if (!parent) return false;
    if (ts.isCallExpression(parent) && parent.arguments.includes(child)) {
      const name = calleeName(parent);
      if (name === 'tr' || name === 'msg' || name === 'describe') return true;
      if (ts.isPropertyAccessExpression(parent.expression) && ZOD_MESSAGE_METHODS.has(name)) return true;
    }
    if (ts.isPropertyAssignment(parent) && parent.initializer === child) {
      const key =
        parent.name && (ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name))
          ? parent.name.text
          : null;
      const obj = parent.parent;
      const holder = obj?.parent;
      if (holder && ts.isCallExpression(holder) && holder.arguments.includes(obj)) {
        const name = calleeName(holder);
        if (name === 'localized') return true;
        if (name === 'defineTool' && (key === 'title' || key === 'description')) return true;
        if (
          (key === 'message' || key === 'error') &&
          ts.isPropertyAccessExpression(holder.expression) &&
          ZOD_MESSAGE_METHODS.has(name)
        ) {
          return true;
        }
        if (
          (key === 'message' || key === 'error') &&
          ts.isIdentifier(holder.expression) &&
          holder.expression.text === 'z'
        )
          return true;
      }
      if (
        (key === 'message' || key === 'error') &&
        holder &&
        ts.isCallExpression(holder) &&
        calleeName(holder) &&
        ZOD_MESSAGE_METHODS.has(calleeName(holder))
      ) {
        return true;
      }
    }
    return false;
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isLiteralTypeNode(node)) return;
    if (ts.isTaggedTemplateExpression(node) && isTranslationTag(node.tag)) {
      const id = templateId(node.template);
      const context = tagContext(node.tag);
      if (HANGUL.test(id))
        ids.push({ id: context ? `${context}${CONTEXT}${id}` : id, line: lineOf(node) + 1 });
      if (ts.isTemplateExpression(node.template))
        for (const span of node.template.templateSpans) visit(span.expression);
      return;
    }
    const text = literalText(node);
    if (text !== null && HANGUL.test(text)) {
      const isKey =
        node.parent &&
        (ts.isPropertyAssignment(node.parent) || ts.isPropertySignature(node.parent)) &&
        node.parent.name === node;
      if (marked(node)) {
        if (ts.isTemplateExpression(node)) {
          untranslated.push({ id: text, line: lineOf(node) + 1, reason: 'template with values: use t`...`' });
        } else {
          ids.push({ id: text, line: lineOf(node) + 1 });
        }
      } else if (!ignoredFile && !ignored(node)) {
        untranslated.push({
          id: ts.isJsxText(node) ? text.trim() : text,
          line: lineOf(node) + 1,
          ...(isKey ? { reason: 'key' } : {}),
        });
      }
      if (ts.isTemplateExpression(node)) for (const span of node.templateSpans) visit(span.expression);
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return { ids, untranslated };
}

/** Keys and values of the string-keyed entries in catalog files (`{ '한국어': 'English' }`). */
export function loadCatalog(paths, conflicts = []) {
  const entries = new Map();
  const files = paths.flatMap((p) => {
    const abs = join(ROOT, p);
    try {
      return statSync(abs).isDirectory() ? walkFiles(abs) : [abs];
    } catch {
      return [];
    }
  });
  for (const file of files) {
    const sf = parse(file);
    const visit = (node) => {
      if (
        ts.isPropertyAssignment(node) &&
        (ts.isStringLiteral(node.name) ||
          ts.isNoSubstitutionTemplateLiteral(node.name) ||
          ts.isIdentifier(node.name))
      ) {
        const value = node.initializer;
        if (ts.isStringLiteralLike(value)) {
          const previous = entries.get(node.name.text);
          if (previous && previous.value !== value.text) {
            conflicts.push({ id: node.name.text, a: previous, b: { value: value.text, file } });
          }
          entries.set(node.name.text, { value: value.text, file });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return entries;
}

function placeholders(text) {
  return [...new Set(text.match(/\{\d+\}/g) ?? [])].sort().join(',');
}

export function checkScope(name) {
  const scope = SCOPES[name];
  const conflictList = [];
  const catalog = loadCatalog(scope.catalogs, conflictList);
  // The same Korean id translated two ways: the catalog loaded last silently wins at run time.
  const conflicts = conflictList.map((c) => ({
    id: c.id,
    file: relative(ROOT, c.b.file),
    line: 0,
    translation: `${JSON.stringify(c.a.value)} (${relative(ROOT, c.a.file)}) vs ${JSON.stringify(c.b.value)}`,
  }));
  const files = scope.sources
    .flatMap((s) => walkFiles(join(ROOT, s)))
    .filter((f) => {
      const rel = relative(ROOT, f);
      if (rel.includes('/i18n/')) return false;
      return !(scope.exclude ?? []).some((x) => rel.includes(x));
    });
  const missing = [];
  const untranslated = [];
  const mismatched = [];
  const seen = new Set();
  for (const file of files) {
    const rel = relative(ROOT, file);
    const result = scanFile(file);
    for (const u of result.untranslated) untranslated.push({ file: rel, ...u });
    for (const { id, line } of result.ids) {
      const hit = catalog.get(id);
      if (!hit) {
        if (!seen.has(id)) missing.push({ id, file: rel, line });
        seen.add(id);
      } else if (placeholders(hit.value) !== placeholders(id.slice(id.indexOf(CONTEXT) + 1))) {
        mismatched.push({ id, file: rel, line, translation: hit.value });
      }
    }
  }
  return { missing, untranslated, mismatched, conflicts, catalogSize: catalog.size };
}

function main() {
  const [command = 'check', ...args] = process.argv.slice(2);
  if (command === 'missing') {
    const name = args[0];
    if (!SCOPES[name]) throw new Error(`unknown scope: ${name} (${Object.keys(SCOPES).join(', ')})`);
    const filter = args[1];
    const { missing } = checkScope(name);
    console.log(
      JSON.stringify(
        missing.filter((m) => !filter || m.file.includes(filter)),
        null,
        2,
      ),
    );
    return;
  }
  if (command === 'literals') {
    for (const f of args) {
      const { untranslated } = scanFile(join(process.cwd(), f));
      for (const u of untranslated) console.log(`${f}:${u.line}\t${u.reason ? `[${u.reason}] ` : ''}${u.id}`);
    }
    return;
  }
  let failed = false;
  for (const name of args.length ? args : Object.keys(SCOPES)) {
    const { missing, untranslated, mismatched, conflicts, catalogSize } = checkScope(name);
    const bad = missing.length + untranslated.length + mismatched.length + conflicts.length;
    console.log(
      `${name}: ${catalogSize} translations, ${missing.length} missing, ${untranslated.length} untranslated, ${mismatched.length} placeholder mismatches, ${conflicts.length} conflicting translations`,
    );
    for (const c of conflicts.slice(0, 20))
      console.log(`  conflict     ${c.file}  ${JSON.stringify(c.id)}: ${c.translation}`);
    for (const m of missing.slice(0, 20))
      console.log(`  missing      ${m.file}:${m.line}  ${JSON.stringify(m.id)}`);
    for (const u of untranslated.slice(0, 20))
      console.log(`  untranslated ${u.file}:${u.line}  ${JSON.stringify(u.id)}`);
    for (const m of mismatched.slice(0, 20))
      console.log(
        `  placeholders ${m.file}:${m.line}  ${JSON.stringify(m.id)} → ${JSON.stringify(m.translation)}`,
      );
    if (bad) failed = true;
  }
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
