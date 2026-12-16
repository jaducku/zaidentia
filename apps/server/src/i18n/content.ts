/**
 * Seeded content (ADR-0027): the contract clause, evaluation and ESG libraries and the demo
 * dataset are stored once, in the installation's language (`DEFAULT_LOCALE`), because they become
 * records people edit. Their text is translated here from its own catalog
 * (`i18n/content/<locale>`), apart from product messages, so a record name never changes how a
 * button or status reads.
 *
 * `t` and `tr` have the names of the message functions so the coverage check (scope `content`)
 * reads these files the same way. Text is written in `currentLocale()`: at startup that is the
 * default locale.
 */
import { type Catalog, currentLocale, type Locale, messageId, SOURCE_LOCALE } from '@zaidentia/shared/i18n';
import { en } from './content/en/index.js';

const CATALOGS: Partial<Record<Locale, Catalog>> = { en };

function format(message: string, values: readonly unknown[]): string {
  if (!values.length) return message;
  return message.replace(/\{(\d+)\}/g, (whole, n: string) => {
    const i = Number(n);
    return i < values.length ? String(values[i] ?? '') : whole;
  });
}

function lookup(id: string, values: readonly unknown[]): string {
  const locale = currentLocale();
  const text = locale === SOURCE_LOCALE ? undefined : CATALOGS[locale]?.[id];
  return format(text ?? id, values);
}

/** A seeded text template in the current locale. */
export function t(strings: TemplateStringsArray, ...values: unknown[]): string {
  return lookup(messageId(strings), values);
}

/** A seeded static text in the current locale. */
export function tr(text: string): string {
  return lookup(text, []);
}

/** The Korean seeded text, for reading back what an earlier seed wrote in another language. */
export function sourceVariants(text: string): string[] {
  const out = new Set([text]);
  for (const catalog of Object.values(CATALOGS)) {
    const v = catalog?.[text];
    if (v) out.add(v);
  }
  return [...out];
}
