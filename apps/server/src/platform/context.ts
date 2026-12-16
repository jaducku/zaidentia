import { createDb, type Db } from '@zaidentia/db';
import { Redis } from 'ioredis';
import type { AppConfig } from '../config.js';
import type { Logger } from '../logger.js';
import { deriveKey } from './crypto.js';
import { configureI18n } from './i18n.js';

export interface AppContext {
  config: AppConfig;
  db: Db;
  redis: Redis;
  logger: Logger;
  keys: {
    cookie: Buffer;
    /** Encrypts portal TOTP secrets at rest. */
    totp: Buffer;
    /** Encrypts sensitive supplier fields (bank account numbers) at rest. */
    field: Buffer;
    /** Signs short-lived file download links. */
    fileLink: Buffer;
  };
  close(): Promise<void>;
}

export function createContext(config: AppConfig, logger: Logger): AppContext {
  configureI18n(config.DEFAULT_LOCALE);
  const { db, client } = createDb({
    url: config.DATABASE_URL,
    max: config.DATABASE_POOL_MAX,
    applicationName: `zaidentia-${config.SRM_ROLE}`,
  });
  const redis = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
  });
  redis.on('error', (err) => logger.error({ err }, 'redis error'));

  return {
    config,
    db,
    redis,
    logger,
    keys: {
      cookie: deriveKey(config.APP_SECRET, 'session-cookie'),
      totp: deriveKey(config.APP_SECRET, 'portal-totp'),
      field: deriveKey(config.APP_SECRET, 'field-encryption'),
      fileLink: deriveKey(config.APP_SECRET, 'file-link'),
    },
    async close() {
      await Promise.allSettled([client.end({ timeout: 5 }), redis.quit()]);
    },
  };
}
