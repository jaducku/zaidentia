// Bundles the server (and the workspace packages it imports, which ship TypeScript sources)
// into dist/. Third-party dependencies stay external and are installed by `pnpm deploy`.
import { rmSync } from 'node:fs';
import { build } from 'esbuild';

rmSync('dist', { recursive: true, force: true });

await build({
  entryPoints: ['src/main.ts', 'src/cli.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  logLevel: 'info',
  plugins: [
    {
      name: 'externalize-node-modules',
      setup(b) {
        b.onResolve({ filter: /^[^./]|^\.[^./]|^\.\.[^/]/ }, (args) => {
          if (args.path.startsWith('@zaidentia/')) return undefined; // bundle workspace sources
          return { path: args.path, external: true };
        });
      },
    },
  ],
});
