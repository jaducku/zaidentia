import type { Catalog } from '@zaidentia/shared/i18n';
import { en as demoA } from './demo-a.js';
import { en as demoB } from './demo-b.js';
import { en as demoC } from './demo-c.js';
import { en as demoD } from './demo-d.js';
import { en as library } from './library.js';

/** English for seeded content: libraries and the demo dataset. */
export const en: Catalog = { ...library, ...demoA, ...demoB, ...demoC, ...demoD };
