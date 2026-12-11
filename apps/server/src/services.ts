import type { Db } from '@zaidentia/db';
import { AvlService } from './modules/masterdata/avl.service.js';
import { BomService } from './modules/masterdata/bom.service.js';
import { ItemService } from './modules/masterdata/items.service.js';
import { SupplierService } from './modules/masterdata/suppliers.service.js';

export interface Services {
  suppliers: SupplierService;
  items: ItemService;
  bom: BomService;
  avl: AvlService;
}

export function createServices(db: Db): Services {
  return {
    suppliers: new SupplierService(db),
    items: new ItemService(db),
    bom: new BomService(db),
    avl: new AvlService(db),
  };
}
