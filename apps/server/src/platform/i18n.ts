import { AsyncLocalStorage } from 'node:async_hooks';
import {
  currentLocale,
  isLocale,
  type Locale,
  matchLocale,
  registerCatalog,
  setLocaleResolver,
} from '@zaidentia/shared/i18n';
import { en as sharedEn } from '@zaidentia/shared/i18n/en';
import { z } from 'zod';
import { en as serverEn } from '../i18n/en/index.js';

/**
 * Server side of message translation (ADR-0027): the current locale is held per request
 * (MCP call, console or portal request, or a mail rendered for its recipient).
 */
const storage = new AsyncLocalStorage<{ locale: Locale }>();
let fallback: Locale = 'ko';

registerCatalog('en', sharedEn);
registerCatalog('en', serverEn);
setLocaleResolver(() => storage.getStore()?.locale ?? fallback);

// zod's own messages follow the current locale too (custom messages are translated with `tr`).
const zodLocales: Record<Locale, ReturnType<typeof z.locales.en>> = {
  ko: z.locales.ko(),
  en: z.locales.en(),
};
z.config({ localeError: (issue) => zodLocales[currentLocale()].localeError?.(issue) });

/** Sets the installation's default language (`DEFAULT_LOCALE`). */
export function configureI18n(defaultLocale: Locale): void {
  fallback = defaultLocale;
}

export function defaultLocale(): Locale {
  return fallback;
}

/** Runs `fn` with `locale` as the current locale. */
export function runWithLocale<T>(locale: Locale | null | undefined, fn: () => T): T {
  return storage.run({ locale: isLocale(locale) ? locale : fallback }, fn);
}

/**
 * Starts the locale of an HTTP request (in an `onRequest` hook; it carries over to later
 * hooks, the handler and the error handler). `setRequestLocale` changes it once the
 * signed-in user is known.
 */
export function enterRequestLocale(locale: Locale): void {
  storage.enterWith({ locale });
}

export function setRequestLocale(locale: Locale): void {
  const store = storage.getStore();
  if (store) store.locale = locale;
}

/** A stored or requested locale, else the installation default. */
export function localeOr(value: string | null | undefined): Locale {
  return isLocale(value) ? value : (matchLocale(value) ?? fallback);
}
