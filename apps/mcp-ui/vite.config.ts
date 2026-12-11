import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const view = process.env.VIEW ?? 'suppliers';

// One self-contained HTML file per view: MCP hosts load views as a single resource.
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    rollupOptions: { input: `${view}.html` },
  },
});
