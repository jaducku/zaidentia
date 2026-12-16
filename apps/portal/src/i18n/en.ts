import type { Catalog } from '@zaidentia/shared/i18n';
import { en as a } from './en-a';
import { en as b } from './en-b';

/** English for the portal's own text. Keys are the Korean source text (ADR-0027). */
export const en: Catalog = { ...a, ...b };
