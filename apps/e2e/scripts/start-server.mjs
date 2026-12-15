// Starts the real, built server for the E2E suite on a freshly wiped database.
// Playwright runs this as its webServer; everything a spec needs it creates itself.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Redis from 'ioredis';
import postgres from 'postgres';
import { ADMIN_EMAIL, APP_SECRET, BASE_URL, DATABASE_URL, PORT, REDIS_URL } from './env.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const apps = resolve(here, '../..');
const serverMain = join(apps, 'server/dist/main.js');
if (!existsSync(serverMain)) throw new Error('apps/server is not built: run `pnpm build` first');

// The server serves the console, portal and MCP views from STATIC_ROOT/<name>, as in the image.
const staticRoot = resolve(here, '../.static');
rmSync(staticRoot, { recursive: true, force: true });
mkdirSync(staticRoot);
for (const name of ['console', 'portal', 'mcp-ui']) {
  const dist = join(apps, name, 'dist');
  if (!existsSync(join(dist, name === 'mcp-ui' ? 'suppliers.html' : 'index.html'))) {
    throw new Error(`apps/${name} is not built: run \`pnpm build\` first`);
  }
  symlinkSync(dist, join(staticRoot, name), 'dir');
}

// Fresh database: create it when missing, then drop everything in it.
const url = new URL(DATABASE_URL);
const dbName = url.pathname.slice(1);
const admin = postgres({ ...pgOptions(url), database: 'postgres' });
const [exists] = await admin`select 1 from pg_database where datname = ${dbName}`;
if (!exists) await admin.unsafe(`create database "${dbName.replaceAll('"', '""')}"`);
await admin.end();
const sql = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
await sql.unsafe(
  'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;',
);
await sql.end();

// Fresh Redis database (portal login state, rate limits, queues).
const redis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
await redis.connect();
await redis.flushdb();
redis.disconnect();

const child = spawn(process.execPath, ['--enable-source-maps', serverMain], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'production',
    APP_VERSION: 'e2e',
    PORT: String(PORT),
    HOST: '127.0.0.1',
    LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? 'warn',
    PUBLIC_URL: BASE_URL,
    DATABASE_URL,
    REDIS_URL,
    APP_SECRET,
    // Never contacted: the suite signs in with a PAT (MCP) and a seeded console session.
    OIDC_ISSUER: 'http://127.0.0.1:9/realms/e2e',
    RUN_MIGRATIONS_ON_START: 'true',
    SEED_DEMO_ON_START: 'true',
    EMBEDDED_WORKER: 'true',
    INITIAL_ADMIN_EMAIL: ADMIN_EMAIL,
    INITIAL_ADMIN_NAME: 'E2E 관리자',
    STATIC_ROOT: staticRoot,
    MIGRATIONS_DIR: join(apps, '../packages/db/drizzle'),
    TRUST_PROXY: 'false',
  },
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 1));

function pgOptions(u) {
  return {
    host: u.hostname,
    port: Number(u.port || 5432),
    username: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    max: 1,
    onnotice: () => {},
  };
}
