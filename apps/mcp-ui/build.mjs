import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const VIEWS = [
  'suppliers',
  'items',
  'bom',
  'avl',
  'onboarding',
  'imports',
  'rfx',
  'approvals',
  'prices',
  'auctions',
  'contracts',
  'performance',
  'orders',
  'quality',
  'risk',
  'analytics',
  'notifications',
  'forms',
];
rmSync('dist', { recursive: true, force: true });
for (const view of VIEWS) {
  execFileSync('npx', ['vite', 'build', '--logLevel', 'warn'], {
    stdio: 'inherit',
    env: { ...process.env, VIEW: view },
  });
}
