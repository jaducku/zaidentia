import type { Db } from '@zaidentia/db';
import { ItemService } from './modules/masterdata/items.service.js';
import { SupplierService } from './modules/masterdata/suppliers.service.js';

export interface Services {
  suppliers: SupplierService;
  items: ItemService;
}

export function createServices(db: Db): Services {
  return {
    suppliers: new SupplierService(db),
    items: new ItemService(db),
  };
}
