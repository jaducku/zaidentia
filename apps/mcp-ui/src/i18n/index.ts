import {
  isLocale,
  type Locale,
  registerCatalog,
  SOURCE_LOCALE,
  setLocaleResolver,
} from '@zaidentia/shared/i18n';
import { en as sharedEn } from '@zaidentia/shared/i18n/en';
import { en } from './en/index';

/**
 * Language of a view (ADR-0027): the SRM account's preference. The server writes it into the
 * view's `<html lang>` and into each tool result's `_meta.locale`, which wins if they differ.
 */
registerCatalog('en', sharedEn);
registerCatalog('en', en);

let locale: Locale = isLocale(document.documentElement.lang) ? document.documentElement.lang : SOURCE_LOCALE;
setLocaleResolver(() => locale);

/** Switches the view's language. Returns whether it changed (the caller re-renders). */
export function setViewLocale(next: unknown): boolean {
  if (!isLocale(next) || next === locale) return false;
  locale = next;
  document.documentElement.lang = next;
  return true;
}
