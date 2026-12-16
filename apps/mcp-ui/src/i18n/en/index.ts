import type { Catalog } from '@zaidentia/shared/i18n';
import { en as analytics } from './analytics';
import { en as approvals } from './approvals';
import { en as auctions } from './auctions';
import { en as avl } from './avl';
import { en as bom } from './bom';
import { en as contracts } from './contracts';
import { en as forms } from './forms';
import { en as imports } from './imports';
import { en as items } from './items';
import { en as notifications } from './notifications';
import { en as onboarding } from './onboarding';
import { en as orders } from './orders';
import { en as performance } from './performance';
import { en as prices } from './prices';
import { en as quality } from './quality';
import { en as rfx } from './rfx';
import { en as risk } from './risk';
import { en as shared } from './shared';
import { en as suppliers } from './suppliers';

/**
 * English for the MCP App views. One file per view (plus `shared.ts` for shared/); keys are
 * the Korean source text (ADR-0027).
 */
const files: Catalog[] = [
  shared,
  analytics,
  approvals,
  auctions,
  avl,
  bom,
  contracts,
  forms,
  imports,
  items,
  notifications,
  onboarding,
  orders,
  performance,
  prices,
  quality,
  rfx,
  risk,
  suppliers,
];

export const en: Catalog = Object.assign({}, ...files);
