// Single source of the E2E environment, shared by the server launcher and the specs.
// Point E2E_DATABASE_URL at a database nothing else uses: the launcher wipes it on every run.
export const PORT = Number(process.env.E2E_PORT ?? 3100);
export const BASE_URL = `http://localhost:${PORT}`;
export const DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgresql://srm:srm@localhost:5432/srm_e2e';
export const REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/9';
export const APP_SECRET = 'e2e-only-secret-not-for-production-0123456789';
export const ADMIN_EMAIL = 'e2e-admin@example.com';
