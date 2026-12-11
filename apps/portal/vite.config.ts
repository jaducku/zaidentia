import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/portal/',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  server: {
    port: 5175,
    proxy: { '/portal/api': 'http://localhost:3000', '/portal/auth': 'http://localhost:3000' },
  },
});
