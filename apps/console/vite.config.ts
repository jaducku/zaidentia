import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/console/',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  server: {
    port: 5174,
    proxy: { '/console/api': 'http://localhost:3000', '/console/auth': 'http://localhost:3000' },
  },
});
