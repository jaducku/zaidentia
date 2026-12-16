import {
  type Catalog,
  currentLocale,
  isLocale,
  type Locale,
  matchLocale,
  registerCatalog,
  setLocaleResolver,
  t,
} from '@zaidentia/shared/i18n';
import { en as sharedEn } from '@zaidentia/shared/i18n/en';
import { en as uiEn } from './i18n/en';

/**
 * Language of a browser app (ADR-0027). Before sign-in it comes from the `zsrm_locale` cookie
 * or the browser; once the account is known, from the account's preference. The cookie also
 * tells the server which language to answer in before sign-in.
 */
const COOKIE = 'zsrm_locale';
let locale: Locale = 'ko';

function cookieLocale(): Locale | null {
  const value = /(?:^|;\s*)zsrm_locale=([a-zA-Z-]+)/.exec(document.cookie)?.[1];
  return isLocale(value) ? value : null;
}

/** Registers the app's catalogs and picks the language to start in. Call before the first render. */
export function initLocale(...catalogs: Array<{ en: Catalog }>): Locale {
  registerCatalog('en', sharedEn);
  registerCatalog('en', uiEn);
  for (const c of catalogs) registerCatalog('en', c.en);
  setLocaleResolver(() => locale);
  locale = cookieLocale() ?? matchLocale(navigator.languages?.join(',') ?? navigator.language) ?? 'ko';
  document.documentElement.lang = locale;
  return locale;
}

/** Switches the language and remembers it in this browser. Returns whether it changed. */
export function applyLocale(next: Locale): boolean {
  const changed = next !== locale;
  locale = next;
  document.documentElement.lang = next;
  // biome-ignore lint/suspicious/noDocumentCookie: a plain first-party cookie the server reads before sign-in
  document.cookie = `${COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
  return changed;
}

export { currentLocale };

/** Readable failure text when the server sent none. */
export function requestFailed(status: number): string {
  return t`요청 실패 (${status})`;
}
