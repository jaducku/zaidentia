import type { Catalog } from '@zaidentia/shared/i18n';
import { en as mcpA } from './mcp-a.js';
import { en as mcpB } from './mcp-b.js';
import { en as modulesA } from './modules-a.js';
import { en as modulesB } from './modules-b.js';
import { en as platform } from './platform.js';
import { en as system } from './system.js';

/** English for the server's own text (ADR-0027). One file per area; keys are the Korean source text. */
export const en: Catalog = { ...platform, ...modulesA, ...modulesB, ...mcpA, ...mcpB, ...system };
