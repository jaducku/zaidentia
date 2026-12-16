/**
 * Message translation (ADR-0027). Dependency-free, so browser bundles can import it.
 *
 * Korean is the source language: the Korean text itself is the message id (gettext style).
 * - `` t`협력사 ${n}건` `` translates now, in the current locale. Its message id is the
 *   template with numbered placeholders (`협력사 {0}건`); translations may reorder them.
 * - `` tx('verb')`승인` `` adds a context, for short words whose translation depends on use.
 * - `tr(text)` translates a static string later, where it is shown: tool titles,
 *   `.describe()` texts, zod messages, `msg()`-marked constants.
 * - `localized({...})` wraps a label record so every read returns the current locale's text.
 *
 * Where the current locale comes from is up to the runtime: the server reads it from the
 * request (AsyncLocalStorage), browser apps from the signed-in account.
 */

export const LOCALES = ['ko', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** The language the product is written in; its text is the message id. */
export const SOURCE_LOCALE: Locale = 'ko';

/** Each language in its own language, for pickers. */
export const LOCALE_NAMES: Record<Locale, string> = {
  ko: '한국어',
  en: 'English',
};

const INTL_LOCALES: Record<Locale, string> = { ko: 'ko-KR', en: 'en-US' };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** Best supported locale for a BCP 47 tag or an Accept-Language header (`en-US,en;q=0.9`). */
export function matchLocale(input: string | null | undefined): Locale | null {
  if (!input) return null;
  for (const part of input.split(',')) {
    const tag = part.split(';')[0]?.trim().toLowerCase() ?? '';
    const base = tag.split(/[-_]/)[0] ?? '';
    if (isLocale(base)) return base;
  }
  return null;
}

export type Catalog = Readonly<Record<string, string>>;

const catalogs = new Map<Locale, Record<string, string>>();

/** Adds translations for a locale. Apps register the catalogs of the text they show. */
export function registerCatalog(locale: Locale, catalog: Catalog): void {
  if (locale === SOURCE_LOCALE) return;
  const existing = catalogs.get(locale);
  if (existing) Object.assign(existing, catalog);
  else catalogs.set(locale, { ...catalog });
}

let resolveLocale: () => Locale = () => SOURCE_LOCALE;

/** Sets how the current locale is found (request context on the server, app state in browsers). */
export function setLocaleResolver(resolver: () => Locale): void {
  resolveLocale = resolver;
}

export function currentLocale(): Locale {
  return resolveLocale();
}

/** BCP 47 tag for `Intl` / `toLocaleString` in the current (or given) locale. */
export function intlLocale(locale: Locale = currentLocale()): string {
  return INTL_LOCALES[locale];
}

const CONTEXT_SEPARATOR = '\u0004';

function lookup(id: string, locale: Locale): string | undefined {
  if (locale === SOURCE_LOCALE) return undefined;
  return catalogs.get(locale)?.[id];
}

function stripContext(id: string): string {
  const at = id.indexOf(CONTEXT_SEPARATOR);
  return at < 0 ? id : id.slice(at + 1);
}

function format(message: string, values: readonly unknown[]): string {
  if (!values.length) return message;
  return message.replace(/\{(\d+)\}/g, (whole, n: string) => {
    const i = Number(n);
    return i < values.length ? String(values[i] ?? '') : whole;
  });
}

const idCache = new WeakMap<TemplateStringsArray, string>();

/** The message id of a template: its text with `{0}`, `{1}`, … where the values go. */
export function messageId(strings: readonly string[]): string {
  let id = strings[0] ?? '';
  for (let i = 1; i < strings.length; i++) id += `{${i - 1}}${strings[i]}`;
  return id;
}

function idOf(strings: TemplateStringsArray): string {
  let id = idCache.get(strings);
  if (id === undefined) {
    id = messageId(strings);
    idCache.set(strings, id);
  }
  return id;
}

/** Translates a message whose id is `id` (with `{n}` placeholders) and fills in `values`. */
export function translate(id: string, values: readonly unknown[] = [], locale = currentLocale()): string {
  return format(lookup(id, locale) ?? stripContext(id), values);
}

/** Translates a Korean source template in the current locale. */
export function t(strings: TemplateStringsArray, ...values: unknown[]): string {
  const locale = currentLocale();
  if (locale === SOURCE_LOCALE) {
    let out = strings[0] ?? '';
    for (let i = 1; i < strings.length; i++) out += String(values[i - 1] ?? '') + strings[i];
    return out;
  }
  return translate(idOf(strings), values, locale);
}

/** `t` with a context, for a short text that translates differently by use (`tx('verb')`). */
export function tx(context: string) {
  return (strings: TemplateStringsArray, ...values: unknown[]): string =>
    translate(`${context}${CONTEXT_SEPARATOR}${idOf(strings)}`, values);
}

/** Translates a static Korean string (a message id) where it is shown; unknown text passes through. */
export function tr(text: string, locale?: Locale): string;
export function tr(text: string | null | undefined, locale?: Locale): string | null | undefined;
export function tr(text: string | null | undefined, locale?: Locale): string | null | undefined {
  if (text == null) return text;
  return lookup(text, locale ?? currentLocale()) ?? text;
}

/** Marks a static string for translation where it is shown (with `tr`). Returns it unchanged. */
export function msg<T extends string>(text: T): T {
  return text;
}

/**
 * A label record whose values are read in the current locale. Keys, iteration and
 * `Object.entries` behave as on the plain record.
 */
export function localized<T extends Record<string, string>>(labels: T): T {
  return new Proxy(labels, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      return typeof value === 'string' ? tr(value) : value;
    },
    getOwnPropertyDescriptor(target, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
      if (descriptor && typeof descriptor.value === 'string') {
        return { ...descriptor, value: tr(descriptor.value) };
      }
      return descriptor;
    },
  });
}

/** Translates the `description` / `title` texts of a JSON Schema (tool input schemas). */
export function translateJsonSchema<T>(schema: T, locale: Locale = currentLocale()): T {
  if (locale === SOURCE_LOCALE) return schema;
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      out[key] =
        (key === 'description' || key === 'title') && typeof value === 'string'
          ? tr(value, locale)
          : walk(value);
    }
    return out;
  };
  return walk(schema) as T;
}

/** Number in the current locale (`1,234.5`). */
export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return value.toLocaleString(intlLocale(), options);
}
