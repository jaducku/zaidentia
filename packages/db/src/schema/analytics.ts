import { date, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { id } from './_common.js';
import { currencies } from './masterdata.js';
import { users } from './platform.js';

/**
 * Exchange rates for analytics (ADR-0017): won per one unit of the currency, valid from a date
 * until the next rate of the same currency. Amounts are converted at the rate in force on the
 * date of the order or receipt.
 */
export const exchangeRates = pgTable(
  'exchange_rates',
  {
    id: id(),
    currency: text()
      .notNull()
      .references(() => currencies.code),
    validFrom: date({ mode: 'string' }).notNull(),
    rate: numeric({ precision: 18, scale: 6, mode: 'number' }).notNull(),
    source: text(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('exchange_rates_currency_from_uq').on(t.currency, t.validFrom)],
);
